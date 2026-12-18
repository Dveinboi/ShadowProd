import http from 'k6/http';
import { check, sleep } from 'k6';

export const options = {
  vus: 20,
  duration: '30s',
  thresholds: {
    http_req_duration: ['p(99)<50'], // <50ms p99 end-to-end
    http_req_failed: ['rate<0.01'],
  },
};

export default function () {
  const res = http.get('http://localhost:8000/api/products?limit=5');
  check(res, { 'status is 200': (r) => r.status === 200 });
  sleep(0.05);
}
