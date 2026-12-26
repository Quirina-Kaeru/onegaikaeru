// Testes do site kaeru.sbs. Uso (na pasta do repositório onegaikaeru, ou com KAERU_SITE apontando para ela):
//   node --test site.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

const RAIZ = path.resolve(process.env.KAERU_SITE || '.');
const ler = (f) => readFileSync(path.join(RAIZ, f), 'utf8');
const paginas = readdirSync(RAIZ).filter((f) => f.endsWith('.html'));
const html = Object.fromEntries(paginas.map((p) => [p, ler(p)]));
const todos = (re, s) => [...s.matchAll(re)].map((m) => m[1]);
const arquivoDe = (url) => (url === '/' ? 'index.html' : /\.[a-z0-9]+$/i.test(url) ? url.replace(/^\//, '') : url.replace(/^\//, '') + '.html');
const api = async () => (await import('data:text/javascript,' + encodeURIComponent(ler('api/metrica.js')))).default;

async function chamar(req) {
  const logs = [], original = console.log, res = { code: 0, status(c) { this.code = c; return this; }, end() {} };
  const handler = await api();
  console.log = (l) => logs.push(l);
  try { handler(req, res); } finally { console.log = original; }
  return { code: res.code, logs };
}

test('achou as páginas do site', () => assert.ok(paginas.includes('index.html'), `sem index.html em ${RAIZ}`));

test('links internos, imagens e âncoras existem', () => {
  const quebrados = [];
  for (const [p, h] of Object.entries(html)) {
    for (const u of [...todos(/(?:href|src)="([^"]+)"/g, h), ...todos(/src:'([^']+)'/g, h)]) {
      if (/^(https?:|mailto:|data:)/.test(u)) continue;
      const [rota, ancora] = u.split('#');
      const alvo = rota ? arquivoDe(rota) : p;
      if (!existsSync(path.join(RAIZ, alvo))) quebrados.push(`${p}: ${u}`);
      else if (ancora && !(html[alvo] || '').includes(`id="${ancora}"`)) quebrados.push(`${p}: âncora ${u}`);
    }
  }
  assert.deepEqual(quebrados, []);
});

test('toda página tem idioma, título, descrição, canonical e alt nas imagens', () => {
  const faltas = [];
  for (const [p, h] of Object.entries(html)) {
    if (!/<html lang="pt-BR">/.test(h)) faltas.push(`${p}: lang`);
    if (!/<title>[^<]+<\/title>/.test(h)) faltas.push(`${p}: title`);
    if (!/<meta name="description" content="[^"]+"/.test(h)) faltas.push(`${p}: description`);
    if (!/<link rel="canonical"/.test(h)) faltas.push(`${p}: canonical`);
    for (const img of h.match(/<img\b[^>]*>/g) || []) if (!/\balt="/.test(img)) faltas.push(`${p}: ${img.slice(0, 60)}`);
  }
  assert.deepEqual(faltas, []);
});

test('sitemap lista todas as páginas', () => {
  const rotas = todos(/<loc>https:\/\/kaeru\.sbs(\/[^<]*)<\/loc>/g, ler('sitemap.xml')).map(arquivoDe).sort();
  assert.deepEqual(rotas, [...paginas].sort());
});

test('links em nova aba usam noopener', () => {
  const ruins = Object.entries(html).flatMap(([p, h]) => (h.match(/<a\b[^>]*target="_blank"[^>]*>/g) || []).filter((a) => !/noopener/.test(a)).map((a) => `${p}: ${a}`));
  assert.deepEqual(ruins, []);
});

test('versão do APK é a mesma em todas as páginas', () => {
  const v = {};
  for (const [p, h] of Object.entries(html)) { const m = h.match(/APK (\d+\.\d+) · código (\d+)/); if (m) v[p] = `${m[1]} (${m[2]})`; }
  assert.equal(new Set(Object.values(v)).size, 1, JSON.stringify(v));
});

test('tamanho do ZIP é o mesmo em todas as páginas', () => {
  const t = {};
  for (const [p, h] of Object.entries(html)) { const m = h.match(/ZIP:? (\d+,\d) MB/); if (m) t[p] = m[1]; }
  assert.equal(new Set(Object.values(t)).size, 1, JSON.stringify(t));
});

test('data do beta é a mesma em todas as páginas', () => {
  const d = {};
  for (const [p, h] of Object.entries(html)) { const m = h.match(/Beta 1\.0(?: —)? atualizado em (\d\d\/\d\d\/\d{4})/); if (m) d[p] = m[1]; }
  assert.equal(new Set(Object.values(d)).size, 1, JSON.stringify(d));
});

test('histórico marca só uma versão como "Compilação atual"', () =>
  assert.equal((html['changelog.html'].match(/Compilação atual:/g) || []).length, 1));

test('instalação publica dois SHA-256 válidos', () =>
  assert.equal(new Set(html['instalacao.html'].match(/\b[0-9a-f]{64}\b/g)).size, 2));

test('página inicial tem JSON-LD válido', () => {
  const blocos = todos(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g, html['index.html']);
  assert.ok(blocos.length); blocos.forEach((b) => JSON.parse(b));
});

test('todo clique marcado no site é aceito pela API de métricas', async () => {
  const eventos = [...new Set(Object.values(html).flatMap((h) => todos(/data-metric="([^"]+)"/g, h)))];
  const perdidos = [];
  for (const evento of eventos) if (!(await chamar({ method: 'POST', body: { evento, pagina: '/' } })).logs.length) perdidos.push(evento);
  assert.deepEqual(perdidos, []);
});

test('API de métricas rejeita método, evento e página inválidos', async () => {
  assert.equal((await chamar({ method: 'GET' })).code, 405);
  for (const body of [undefined, '{quebrado', { evento: 'x' }, { evento: 'download', pagina: 'https://mal.com' }, { evento: 'download', pagina: '/a\nb' }]) {
    const r = await chamar({ method: 'POST', body });
    assert.equal(r.code, 204); assert.deepEqual(r.logs, []);
  }
});

test('API de métricas registra só evento, página e dia', async () => {
  const r = await chamar({ method: 'POST', headers: { 'user-agent': 'x' }, body: { evento: 'download', pagina: '/', ip: '1.2.3.4' } });
  assert.deepEqual(Object.keys(JSON.parse(r.logs[0])).sort(), ['dia', 'metrica', 'pagina']);
});
