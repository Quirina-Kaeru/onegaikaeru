// Voz IA do Echo — Kaeru App
// POST /api/voz { "texto": "..." } -> audio/mpeg
// Teste de voz (opcional): { "texto": "...", "voz": "fabio-agent" }
// Só vozes masculinas pt-BR da lista abaixo; qualquer outra é ignorada.
// Chave da Speechify só no servidor (variável SPEECHIFY_API_KEY na Vercel).
// Cache de frases repetidas + limite por aparelho pra proteger a cota grátis.
// NENHUMA chave real neste arquivo — só nomes de variáveis de ambiente.

const cache = new Map(); // "voz\ntexto" -> Buffer mp3 (instância quente)
const hits = new Map(); // ip -> { count, resetAt }
const MAX_TEXTO = 320;
const LIMITE_HORA = 240; // dicas por hora por aparelho, folgado pra partida
const MAX_CACHE = 500;
const TIMEOUT_MS = 8_000; // provedor lento não segura a dica: app cai pra voz do aparelho
// Vozes nativas pt-BR recomendadas pela Speechify (staff picks).
// geffen_32, o padrão anterior, é voz en-US lendo português: saiu.
// Padrão novo: Fábio. Thiago e Wesley entram só pra amostra comparada
// com a mesma frase; depois do veredito, fica só a escolhida.
const VOZ_PADRAO = "fabio-agent";
const VOZES_TESTE = new Set(["fabio-agent", "thiago", "wesley"]);

function limiteOk(ip) {
  const agora = Date.now();
  const atual = hits.get(ip);
  if (!atual || agora > atual.resetAt) {
    // Não deixar o mapa crescer sem fim numa instância quente:
    // limpa janelas vencidas quando ele fica grande.
    if (hits.size > 10_000) {
      for (const [chaveIp, janela] of hits) {
        if (agora > janela.resetAt) hits.delete(chaveIp);
      }
    }
    hits.set(ip, { count: 1, resetAt: agora + 3600_000 });
    return true;
  }
  atual.count += 1;
  return atual.count <= LIMITE_HORA;
}

function lerPedido(req) {
  // A Vercel entrega objeto quando o Content-Type é JSON; se vier
  // string (cliente sem o header certo), tenta interpretar igual.
  let corpo = req.body;
  if (typeof corpo === "string") {
    try {
      corpo = JSON.parse(corpo);
    } catch {
      return { texto: "", vozPedida: "" };
    }
  }
  if (!corpo || typeof corpo.texto !== "string") return { texto: "", vozPedida: "" };
  // Normaliza espaços e tira caracteres de controle: a mesma frase
  // com espaço duplo reaproveita o cache em vez de pagar de novo.
  const texto = corpo.texto.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  const vozPedida = typeof corpo.voz === "string" ? corpo.voz.trim() : "";
  return { texto, vozPedida };
}

function ipDoPedido(req) {
  // x-real-ip é o que a Vercel carimba; o primeiro item do
  // x-forwarded-for pode vir forjado pelo cliente.
  const real = String(req.headers["x-real-ip"] ?? "").trim();
  if (real) return real;
  return String(req.headers["x-forwarded-for"] ?? "desconhecido").split(",")[0].trim() || "desconhecido";
}

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "POST") return res.status(405).json({ erro: "metodo" });

  const { texto, vozPedida } = lerPedido(req);
  if (!texto || texto.length > MAX_TEXTO) {
    return res.status(400).json({ erro: "texto" });
  }

  // Pedido de teste só vale dentro da lista pt-BR; fora dela, vale a
  // voz configurada no servidor ou o padrão brasileiro.
  const vozConfigurada = process.env.SPEECHIFY_VOICE_ID;
  const voz = VOZES_TESTE.has(vozPedida)
    ? vozPedida
    : vozConfigurada && vozConfigurada !== "geffen_32"
      ? vozConfigurada
      : VOZ_PADRAO;
  // A voz entra na chave: trocar SPEECHIFY_VOICE_ID não serve áudio
  // da voz antiga que ficou numa instância quente.
  const chaveCache = `${voz}\n${texto}`;
  const emCache = cache.get(chaveCache);
  if (emCache) {
    // Cache não consome o limite por IP: frase repetida não custa
    // provedor, então não pode virar 429 no meio da partida.
    res.setHeader("Content-Type", "audio/mpeg");
    res.setHeader("Cache-Control", "public, max-age=86400");
    res.setHeader("X-Kaeru-Cache", "1");
    return res.status(200).send(emCache);
  }

  if (!limiteOk(ipDoPedido(req))) return res.status(429).json({ erro: "limite" });

  const chave = process.env.SPEECHIFY_API_KEY;
  if (!chave) return res.status(503).json({ erro: "sem-chave" });

  const escapar = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  try {
    const resposta = await fetch("https://api.speechify.ai/v1/audio/speech", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${chave}`,
      },
      body: JSON.stringify({
        input: `<speak><prosody rate="98%" pitch="+20%">${escapar(texto)}</prosody></speak>`,
        voice_id: voz,
        model: "simba-3.5",
        language: "pt-BR",
        audio_format: "mp3",
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!resposta.ok) {
      return res.status(502).json({ erro: "provedor", status: resposta.status });
    }
    const dados = await resposta.json().catch(() => null);
    if (!dados || typeof dados.audio_data !== "string" || !dados.audio_data) {
      return res.status(502).json({ erro: "sem-audio" });
    }
    const mp3 = Buffer.from(dados.audio_data, "base64");
    // Base64 inválido/vazio não entra no cache: senão a frase fica
    // muda pra sempre na instância quente.
    if (mp3.length === 0) return res.status(502).json({ erro: "sem-audio" });
    if (cache.size >= MAX_CACHE) cache.clear();
    cache.set(chaveCache, mp3);
    res.setHeader("Content-Type", "audio/mpeg");
    res.setHeader("Cache-Control", "public, max-age=86400");
    res.setHeader("X-Kaeru-Cache", "0");
    return res.status(200).send(mp3);
  } catch {
    // Inclui timeout do provedor: o app trata qualquer erro caindo
    // pra voz do aparelho, sem travar a partida.
    return res.status(502).json({ erro: "rede" });
  }
}
