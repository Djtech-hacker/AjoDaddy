import http from 'k6/http';
import { sleep, check } from 'k6';
import { Rate } from 'k6/metrics';

const errorRate = new Rate('real_errors');
const throttled = new Rate('throttled_429');

export const options = {
  scenarios: {
    ramping_load: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        { duration: '30s', target: 10 },
        { duration: '1m', target: 50 },
        { duration: '30s', target: 0 },
      ],
      gracefulRampDown: '10s',
    },
  },
  thresholds: {
    real_errors: [{ threshold: 'rate<0.01', abortOnFail: true, delayAbortEval: '20s' }],
    'http_req_duration{expected_response:true}': ['p(95)<2000'],
    checks: ['rate>0.99'],
  },
};

export default function () {
  const res = http.get('https://ajodaddy.onrender.com/api/platform/status', { timeout: '30s' });
  const isThrottled = res.status === 429;
  const isSuccessful = res.status === 200;
  throttled.add(isThrottled ? 1 : 0);
  errorRate.add(!isSuccessful && !isThrottled ? 1 : 0);
  check(res, { 'status is 200': (r) => r.status === 200 });
  sleep(1);
}
