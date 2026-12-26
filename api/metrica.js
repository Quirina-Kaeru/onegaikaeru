// Contagem agregada de cliques (download / discord / loja / youtube).
// Não guarda IP, user-agent, cookie nem identificador: só evento + página,
// em log estruturado. Agregação durável depende de destino externo aprovado.
const EVENTOS = new Set(['download', 'discord', 'loja', 'youtube']);
export default function handler(req, res) {
  if (req.method !== 'POST') { res.status(405).end(); return; }
  let corpo = req.body;
  if (typeof corpo === 'string') { try { corpo = JSON.parse(corpo); } catch { corpo = {}; } }
  const evento = corpo && corpo.evento;
  const pagina = String((corpo && corpo.pagina) || '/').slice(0, 80);
  if (!EVENTOS.has(evento) || !/^\/[a-z0-9/_.-]*$/i.test(pagina)) { res.status(204).end(); return; }
  console.log(JSON.stringify({ metrica: evento, pagina, dia: new Date().toISOString().slice(0, 10) }));
  res.status(204).end();
}
