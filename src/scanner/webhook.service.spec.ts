import { createServer } from 'http';
import { AddressInfo } from 'net';
import { Env } from '../config';
import { ScannerService } from './scanner.service';
import { sign, WebhookService } from './webhook.service';

it('delivers signed decodes and retries failures', async () => {
  const hits: { body: string; sig?: string }[] = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c: Buffer) => (body += c.toString()));
    req.on('end', () => {
      hits.push({ body, sig: req.headers['x-signature'] as string });
      res.statusCode = hits.length === 1 ? 500 : 204; // first attempt fails
      res.end();
    });
  });
  await new Promise<void>((r) => server.listen(0, r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/hook`;
  const svc = new WebhookService(
    { WEBHOOK_URLS: [url], WEBHOOK_SECRET: 'secretsecret' } as Env,
    {} as ScannerService,
  );
  const decode = {
    data: '42',
    raw: 'NDI=',
    symbology: 'EAN-13',
    symbologyId: 11,
    timestamp: '2026-12-18T10:00:00.000Z',
  };
  try {
    await expect(svc.deliver(url, decode)).resolves.toBe(true);
  } finally {
    server.close();
  }
  expect(hits).toHaveLength(2);
  expect(JSON.parse(hits[1].body)).toEqual(decode);
  expect(hits[1].sig).toBe(sign(hits[1].body, 'secretsecret'));
});
