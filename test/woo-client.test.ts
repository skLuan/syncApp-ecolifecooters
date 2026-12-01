import { afterEach, describe, expect, it, vi } from 'vitest';
import { PermanentError, RetryableError } from '../src/core/errors.js';
import { WooClient } from '../src/sources/woo/client.js';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const client = () =>
  new WooClient({
    baseUrl: 'https://tienda.example.com/',
    consumerKey: 'ck',
    consumerSecret: 'cs',
  });

afterEach(() => vi.unstubAllGlobals());

describe('WooClient', () => {
  it('listOrders pide página a página hasta que una viene incompleta', async () => {
    const pages = [[{ id: 1 }, { id: 2 }], [{ id: 3 }]];
    const fetchMock = vi.fn(async () => json(pages.shift() ?? []));
    vi.stubGlobal('fetch', fetchMock);

    const orders = await client().listOrders({
      after: '2026-11-01T00:00:00',
      before: '2026-12-01T00:00:00',
      perPage: 2,
    });

    expect(orders).toEqual([{ id: 1 }, { id: 2 }, { id: 3 }]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const u = new URL(url);
    expect(u.pathname).toBe('/wp-json/wc/v3/orders');
    expect(Object.fromEntries(u.searchParams)).toMatchObject({
      after: '2026-11-01T00:00:00',
      dates_are_gmt: 'true',
      status: 'any',
      per_page: '2',
      page: '1',
    });
    expect(init.method).toBe('GET');
    expect((init.headers as Record<string, string>).Authorization).toBe(
      `Basic ${Buffer.from('ck:cs').toString('base64')}`,
    );
  });

  it('clasifica errores: 5xx, 429 y red = reintento; 4xx = permanente', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => json({}, 503)),
    );
    await expect(client().getOrder('1')).rejects.toThrow(RetryableError);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => json({}, 429)),
    );
    await expect(client().getOrder('1')).rejects.toThrow(RetryableError);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => json({ code: 'woocommerce_rest_cannot_view' }, 401)),
    );
    await expect(client().getOrder('1')).rejects.toThrow(PermanentError);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('fetch failed');
      }),
    );
    await expect(client().getOrder('1')).rejects.toThrow(RetryableError);
  });

  it('setOrderMeta hace PUT con la meta', async () => {
    const fetchMock = vi.fn(async () => json({}));
    vi.stubGlobal('fetch', fetchMock);
    await client().setOrderMeta('57330', '_odoo_id', '501');
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://tienda.example.com/wp-json/wc/v3/orders/57330');
    expect(init.method).toBe('PUT');
    expect(JSON.parse(String(init.body))).toEqual({
      meta_data: [{ key: '_odoo_id', value: '501' }],
    });
  });
});
