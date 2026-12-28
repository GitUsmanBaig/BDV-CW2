"""Real historical data plus synthetic live edge cases, never used as observations."""
import asyncio
import csv
import io
import unittest
from datetime import datetime, timedelta, timezone
from unittest.mock import AsyncMock, patch

import httpx
import pandas as pd
from fastapi.testclient import TestClient
from main import (app, load_history, validate_history, clean_live, live_facts, LiveService,
                  clean_ovation, aurora_facts, AuroraService, AURORA_STALE_SECONDS)


def ovation_payload(observed='2026-12-01T00:00:00Z', forecast='2026-12-01T01:00:00Z'):
    """Synthetic all-zero OVATION grid in NOAA's layout (longitude-major triples)."""
    return {'Observation Time': observed, 'Forecast Time': forecast,
            'Data Format': '[Longitude, Latitude, Aurora]', 'type': 'MultiPoint',
            'coordinates': [[lon, lat, 0] for lon in range(360) for lat in range(-90, 91)]}


class BackendTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)

    def test_real_snapshot(self):
        response = self.client.get('/api/history')
        self.assertEqual(response.status_code, 200)
        data = response.json()
        self.assertEqual(data['summary']['intervals'], 2920)
        self.assertEqual(data['summary']['storm_intervals'], 116)
        self.assertEqual(data['summary']['run_count'], 55)
        self.assertEqual(data['summary']['longest_run_hours'], 42)
        self.assertEqual(sum(x['count'] for x in data['histogram']), 2920)
        self.assertEqual(sum(r['wind_speed_kms'] is None for r in data['rows']), 132)
        self.assertEqual(sum(r['bz_gsm_nt'] is None for r in data['rows']), 125)

    def test_filter_and_export(self):
        query = '?start=2026-01-01&end=2026-01-31'
        data = self.client.get('/api/history' + query).json()
        self.assertEqual(data['summary']['intervals'], 248)
        self.assertEqual(data['summary']['storm_intervals'], 23)
        rows = list(csv.DictReader(io.StringIO(self.client.get('/api/history/export' + query).text)))
        self.assertEqual(len(rows), 248)
        self.assertTrue(all(r['time_utc'].startswith('2026-01') for r in rows))

    def test_invalid_dates(self):
        for a,b in [('2026-02-30','2026-03-01'),('2026-02-02','2026-01-01'),('2025-01-01','2026-01-01'),('01/11/2025','2026-01-01')]:
            self.assertEqual(self.client.get('/api/history',params={'start':a,'end':b}).status_code,422)

    def test_utc_day_boundary(self):
        data=self.client.get('/api/history?start=2026-07-01&end=2026-07-01').json()
        self.assertEqual(len(data['rows']),8)
        self.assertTrue(data['rows'][0]['time_utc'].endswith('00:00:00.000Z'))
        self.assertTrue(data['rows'][-1]['time_utc'].endswith('21:00:00.000Z'))

    def test_reject_dst_shift(self):
        df=load_history().copy()
        df.loc[1200,'time_utc'] += pd.Timedelta(hours=1)
        with self.assertRaisesRegex(ValueError,'UTC intervals'): validate_history(df,exported=True)

    def test_reject_partial_mean(self):
        df=load_history().copy()
        df.loc[0,'wind_valid_hours']=2
        with self.assertRaisesRegex(ValueError,'all three'): validate_history(df,exported=True)

    def test_reject_duplicate_timestamp(self):
        df=load_history().copy()
        df.loc[1,'time_utc']=df.loc[0,'time_utc']
        with self.assertRaisesRegex(ValueError,'duplicate'): validate_history(df,exported=True)

    def test_live_fractional_and_invalid(self):
        payload=[{'time_tag':'2026-12-01T00:00:00Z','estimated_kp':'5.33','kp_index':5},
                 {'time_tag':'2026-12-01T00:01:00Z','estimated_kp':99},
                 {'time_tag':'2026-12-01T00:02:00Z','estimated_kp':'bad'},
                 {'time_tag':'broken','estimated_kp':4}]
        rows,stats=clean_live(payload,datetime(2026,12,1,0,3,tzinfo=timezone.utc))
        self.assertEqual(rows[0]['kp_estimate'],5.33)
        self.assertIsNone(rows[1]['kp_estimate'])
        self.assertEqual(stats['invalid_or_missing_kp'],2)
        self.assertEqual(stats['invalid_or_future_timestamp_rows'],1)

    def test_live_duplicates_and_conflicts(self):
        a={'time_tag':'2026-12-01T00:00:00Z','estimated_kp':2}
        rows,stats=clean_live([a,a,{'time_tag':'2026-12-01T00:01:00Z','estimated_kp':3},
                              {'time_tag':'2026-12-01T00:01:00Z','estimated_kp':4}],
                             datetime(2026,12,1,0,3,tzinfo=timezone.utc))
        self.assertEqual(stats['exact_duplicates_removed'],1)
        self.assertEqual(stats['conflicting_timestamp_rows'],2)
        self.assertEqual(len(rows),1)

    def test_stale_and_newest_missing(self):
        rows=[{'time_utc':'2026-12-01T00:00:00Z','kp_estimate':2},
              {'time_utc':'2026-12-01T00:01:00Z','kp_estimate':None}]
        result=live_facts(rows,now=datetime(2026,12,1,0,11,tzinfo=timezone.utc))
        self.assertTrue(result['is_stale'])
        self.assertTrue(result['latest_record_missing'])
        self.assertEqual(result['latest']['kp_estimate'],2)
        fresh=live_facts(rows,now=datetime(2026,12,1,0,5,tzinfo=timezone.utc))
        self.assertFalse(fresh['is_stale'])

    def test_noaa_outage(self):
        async def check():
            with patch('main.httpx.AsyncClient.get',new=AsyncMock(side_effect=httpx.ConnectError('offline'))):
                result=await LiveService().get()
            self.assertEqual(result['state'],'unavailable')
            self.assertIsNone(result['latest'])
            self.assertEqual(result['rows'],[])
        asyncio.run(check())

    def test_noaa_outage_with_cache(self):
        async def check():
            service=LiveService()
            service.saved={'rows':[{'time_utc':'2026-01-01T00:00:00Z','kp_estimate':6.33}],
                           'retrieved_at_utc':'2026-01-01T00:00:10Z','cleaning':{}}
            with patch('main.httpx.AsyncClient.get',new=AsyncMock(side_effect=httpx.ConnectError('offline'))):
                result=await service.get()
            self.assertEqual(result['state'],'cached_after_error')
            self.assertEqual(result['latest']['kp_estimate'],6.33)
            self.assertTrue(result['is_stale'])
        asyncio.run(check())

    def test_ovation_grid_cleaning(self):
        payload = ovation_payload()
        coords = payload['coordinates']
        def put(lon, lat, value):
            coords[lon * 181 + lat + 90][2] = value
        put(10, 60, 40); put(5, 55, 12); put(200, -65, 25)
        coords.append([10, 60, 40])            # identical repeat: removed
        coords.append([20, 70, 5])             # disagrees with the existing 0: quarantined
        coords += [[1.5, 10, 3], [0, 95, 3], [0, 0, 101], ['x', 0, 0], [0, 0], [True, 0, 0], [0, 0, float('nan')]]
        out = clean_ovation(payload, now=datetime(2026, 12, 1, 0, 5, tzinfo=timezone.utc))
        self.assertEqual(out['cleaning'], {'raw_cells': 65169, 'invalid_cells': 7, 'exact_duplicates_removed': 1,
                                           'conflicting_cell_rows': 2, 'valid_cells': 65159, 'missing_cells': 1})
        values = out['grid']['values']
        self.assertEqual(len(values), 360 * 181)
        self.assertEqual(values[(60 + 90) * 360 + 10], 40)
        self.assertEqual(values[(-65 + 90) * 360 + 200], 25)
        self.assertIsNone(values[(70 + 90) * 360 + 20])
        self.assertEqual(out['summary']['north'], {'max_percent': 40, 'equatorward_lat_at_reach_percent': 55})
        self.assertEqual(out['summary']['south'], {'max_percent': 25, 'equatorward_lat_at_reach_percent': 65})
        self.assertEqual(out['lead_minutes'], 60)

    def test_ovation_rejects_bad_grids(self):
        now = datetime(2026, 12, 1, 0, 5, tzinfo=timezone.utc)
        future = ovation_payload(observed='2026-12-01T01:00:00Z', forecast='2026-12-01T02:00:00Z')
        backwards = ovation_payload(forecast='2026-11-30T23:00:00Z')
        partial = ovation_payload(); partial['coordinates'] = partial['coordinates'][:30000]
        badtime = ovation_payload(); badtime['Observation Time'] = 'not a time'
        for payload in (future, backwards, partial, badtime, [], {'coordinates': []}):
            with self.assertRaises(ValueError):
                clean_ovation(payload, now=now)

    def test_aurora_age_outage_and_cache(self):
        saved = {'observation_time_utc': '2026-12-01T00:00:00Z'}
        start = datetime(2026, 12, 1, tzinfo=timezone.utc)
        self.assertFalse(aurora_facts(saved, now=start + timedelta(seconds=AURORA_STALE_SECONDS - 60))['is_stale'])
        self.assertTrue(aurora_facts(saved, now=start + timedelta(seconds=AURORA_STALE_SECONDS + 60))['is_stale'])
        async def check():
            offline = AsyncMock(side_effect=httpx.ConnectError('offline'))
            with patch('main.httpx.AsyncClient.get', new=offline):
                result = await AuroraService().get()
            self.assertEqual(result['state'], 'unavailable')
            self.assertIsNone(result['grid'])
            service = AuroraService()
            service.saved = {**clean_ovation(ovation_payload(), now=start), 'retrieved_at_utc': '2026-12-01T00:00:10Z'}
            with patch('main.httpx.AsyncClient.get', new=offline):
                result = await service.get()
            self.assertEqual(result['state'], 'cached_after_error')
            self.assertEqual(result['observation_time_utc'], '2026-12-01T00:00:00Z')
            self.assertTrue(result['is_stale'])
        asyncio.run(check())

    def test_aurora_endpoint_compressed(self):
        reply = httpx.Response(200, json=ovation_payload(), request=httpx.Request('GET', 'https://example.test'))
        with patch('main.aurora_service', new=AuroraService()), \
             patch('main.httpx.AsyncClient.get', new=AsyncMock(return_value=reply)):
            response = self.client.get('/api/aurora', headers={'Accept-Encoding': 'gzip'})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.headers['content-encoding'], 'gzip')
        data = response.json()
        self.assertEqual(data['state'], 'stale')            # synthetic observation time is in the past
        self.assertEqual(data['cleaning']['valid_cells'], 65160)
        self.assertEqual(data['summary']['north']['equatorward_lat_at_reach_percent'], None)

    def test_cors_quality_and_health(self):
        response=self.client.get('/api/quality',headers={'Origin':'http://localhost:3000'})
        self.assertEqual(response.headers['access-control-allow-origin'],'http://localhost:3000')
        self.assertEqual(response.json()['missing_wind_means'],132)
        self.assertEqual(response.headers['cache-control'],'no-store')
        self.assertEqual(self.client.get('/api/health').json()['historical_rows'],2920)


if __name__=='__main__': unittest.main()
