// monitorBAs.js
const { ProxyAgent, fetch: undiciFetch } = require("undici");
const FormData = require("form-data");

const TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const CHAT_ID = process.env.TELEGRAM_CHAT_ID;
const PROXY_URL = process.env.HTTPS_PROXY_URL;
const BASE_URL = "https://sentry.procempa.com.br";
const INTERVALO_MS = 5 * 60 * 1000; // 5 minutos

const telegramDispatcher = new ProxyAgent(PROXY_URL);
const boIdsEnviados = new Set();

function esperar(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function escapeHtml(valor) {
  if (valor === null || valor === undefined) return "";
  return String(valor)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function parseJsonSeguro(valor, fallback = null) {
  if (typeof valor !== "string") return valor ?? fallback;
  try {
    return JSON.parse(valor);
  } catch {
    return fallback;
  }
}

function formatarDataSentry(data = new Date()) {
  const d = data instanceof Date ? data : new Date(data);
  const dia = String(d.getDate()).padStart(2, "0");
  const mes = String(d.getMonth() + 1).padStart(2, "0");
  const ano = d.getFullYear();
  const hora = String(d.getHours()).padStart(2, "0");
  const minuto = String(d.getMinutes()).padStart(2, "0");
  return `${dia}/${mes}/${ano} ${hora}:${minuto}`;
}

function extensaoPorMime(mimeType) {
  const mapa = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
    "image/gif": "gif",
    "application/pdf": "pdf",
  };
  return mapa[mimeType] || "bin";
}

function extrairNomeArquivoDisposition(disposition = "") {
  const matchStar = disposition.match(/filename\*=UTF-8''([^;\r\n]+)/i);
  if (matchStar?.[1]) {
    try {
      return decodeURIComponent(matchStar[1].trim());
    } catch {
      return matchStar[1].trim();
    }
  }
  const matchSimples = disposition.match(/filename="?([^";\r\n]+)"?/i);
  return matchSimples?.[1]?.trim() || null;
}

function criarMonitorBAs({ sentry, jar, garantirSessao }) {
  async function verificarNovasAprovacoes(dateStart, dateEnd) {
    const agora = new Date();
    const inicioPadrao = new Date(agora.getTime() - 5 * 60 * 1000);

    const dataInicial = dateStart || formatarDataSentry(inicioPadrao);
    const dataFinal = dateEnd || formatarDataSentry(agora);

    const searchDetails = "on";
    const application = "web.sentry";
    const form = new FormData();

    const filters = {
      "Data inicial *": dataInicial,
      "Data final *": dataFinal,
      Aplicação: application === "web.sentry" ? "Área Web" : application,
      "\n                                                    Exibir detalhes\n                                                ":
        searchDetails === "on" ? "Sim" : "Não",
    };

    form.append("date_start", dataInicial);
    form.append("date_end", dataFinal);
    form.append("application", application);
    if (searchDetails) {
      form.append("searchDetails", searchDetails);
    }
    form.append("filters", JSON.stringify(filters));

    const resposta = await sentry.post("/web/audit/apply", form, {
      headers: {
        ...form.getHeaders(),
        Accept: "application/json, text/plain, */*",
        "Accept-Language": "pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7,es;q=0.6",
        "Cache-Control": "no-cache",
        Pragma: "no-cache",
        Referer: `${BASE_URL}/web/reports/audit`,
      },
    });

    const lista = resposta.data?.data;
    if (!Array.isArray(lista)) return [];

    return lista
      .filter((acao) => acao?.action?.includes("Execução de Aprovação de BA GCM"))
      .map((acao) => acao.entity_id?.replace("/", "-"))
      .filter(Boolean);
  }

  async function buscarBA(boId) {
    const caminho = `/web/bos/getBo/${encodeURIComponent(boId)}`;

    const resposta = await sentry.get(caminho, {
      headers: {
        Accept: "application/json, text/plain, */*",
        "Accept-Language": "pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7,es;q=0.6",
        "Cache-Control": "no-cache",
        Pragma: "no-cache",
        Referer: `${BASE_URL}/web/bos/${encodeURIComponent(boId)}/edit`,
      },
    });

    return resposta.data;
  }

  function extrairAnexosBA(ba) {
    const payload = ba?.data ?? ba ?? {};
    const interno = parseJsonSeguro(payload.data, {});

    if (!interno || typeof interno !== "object") {
      return [];
    }

    const anexos = [];

    if (Array.isArray(interno.croqui?.attachs)) {
      for (const item of interno.croqui.attachs) {
        if (item?.attachId) {
          const ext = item.extension ? `.${String(item.extension).replace(/^\./, "")}` : "";
          const nomeBase = item.name || item.attachId;
          const nomeArquivo = nomeBase.endsWith(ext) ? nomeBase : `${nomeBase}${ext}`;
          anexos.push({
            attachId: String(item.attachId),
            nomeArquivo,
          });
        }
      }
    }

    if (Array.isArray(interno.individualList)) {
      for (const ind of interno.individualList) {
        if (!Array.isArray(ind?.attachs)) continue;
        for (const item of ind.attachs) {
          const id = typeof item === "string" ? item : item?.attachId || item?.id;
          if (id) {
            anexos.push({
              attachId: String(id),
              nomeArquivo: item?.name || null,
            });
          }
        }
      }
    }

    return anexos;
  }

  async function buscarAnexoBuffer(attachId, boId, nomeSugerido = null) {
    const caminho = `/web/attach/${encodeURIComponent(attachId)}`;

    const resposta = await sentry.get(caminho, {
      responseType: "arraybuffer",
      headers: {
        Accept: "image/jxl,image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8",
        "Accept-Language": "pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7,es;q=0.6",
        "Cache-Control": "no-cache",
        Pragma: "no-cache",
        Referer: `${BASE_URL}/web/bos/${encodeURIComponent(boId)}/edit`,
      },
    });

    const mimeType = (resposta.headers["content-type"] || "application/octet-stream")
      .split(";")[0]
      .trim();
    const nomeArquivo =
      extrairNomeArquivoDisposition(resposta.headers["content-disposition"]) ||
      nomeSugerido ||
      null;
    const buffer = Buffer.from(resposta.data);

    return { buffer, mimeType, nomeArquivo };
  }

  function formatarMensagemBA(ba) {
    const payload = ba?.data ?? ba ?? {};
    const interno = parseJsonSeguro(payload.data, {});
    const motivosArr = parseJsonSeguro(payload.reason, []);
    const infoMsg = parseJsonSeguro(payload.info_message, {});

    const numeroBo = escapeHtml(payload.id || interno.id || "N/A");
    const origem = escapeHtml(payload.source || "N/A");

    const motivos =
      Array.isArray(motivosArr) && motivosArr.length > 0
        ? motivosArr.map((m) => m?.name).filter(Boolean).join(", ")
        : Array.isArray(interno.occurrenceData?.reason)
          ? interno.occurrenceData.reason.join(", ")
          : "Não informado";

    const ocorrencia = interno.occurrenceData || {};
    const dtFact = escapeHtml(ocorrencia.dtFact || "N/A");
    const dtPlace = escapeHtml(ocorrencia.dtPlace || "N/A");
    const dtEnd = escapeHtml(ocorrencia.dtEnd || "N/A");

    const endereco = escapeHtml(
      payload.address ||
      [
        ocorrencia.address?.address,
        ocorrencia.address?.number,
        ocorrencia.address?.neighborhood,
        ocorrencia.address?.city,
      ]
        .filter(Boolean)
        .join(", ") ||
      "Não informado"
    );

    const guarnicao = interno.garrison || {};
    const prefixo = escapeHtml(
      guarnicao.name || interno.initialData?.garrisonPrefix || "N/A"
    );
    const equipe = escapeHtml(guarnicao.team || "N/A");
    const setor = escapeHtml(
      Array.isArray(guarnicao.sectors) && guarnicao.sectors.length > 0
        ? guarnicao.sectors.join(", ")
        : "N/A"
    );

    const integrantes = Array.isArray(guarnicao.composition)
      ? guarnicao.composition
        .flatMap((c) => c.integrants || [])
        .map((i) => {
          const guerra = i?.contingent?.namewar || i?.contingent?.name || "";
          const pos = i?.position ? ` (${i.position})` : "";
          return `${guerra}${pos}`.trim();
        })
        .filter(Boolean)
        .join(", ")
      : "";

    const relato = escapeHtml(interno.gcmReport || "Sem relato registrado.");

    const dicCondicoes = {
      'VICTIM': 'Vítima',
      'AUTHOR': 'Autor',
      'APPROACHED': 'Abordado',
      'JUVENILE_OFFENDER': 'Menor infrator',
      'ARRESTED': 'Preso',
      'ASCERTAINED': 'Averiguado',
      'REQUESTER': 'Solicitante',
      'STREET_SITUATION': 'Morador de Rua'
    };

    const envolvidos =
      Array.isArray(interno.individualList) && interno.individualList.length > 0
        ? interno.individualList
          .map((ind) => {
            const nome = ind?.name || "Sem nome";
            const cond =
              Array.isArray(ind?.conditions) && ind.conditions.length > 0
                ? ` [${ind.conditions.map(condicao => dicCondicoes[condicao.toUpperCase()] || condicao).join(", ")}]`
                : "";
            return `• ${escapeHtml(nome + cond)}`;
          })
          .join("\n")
        : "";

    const anexosQtd = Array.isArray(interno.croqui?.attachs)
      ? interno.croqui.attachs.length
      : 0;

    const registroPor = escapeHtml(
      [infoMsg?.name, infoMsg?.date].filter(Boolean).join(" em ") ||
      payload.system_user_namewar ||
      payload.system_user_name ||
      "N/A"
    );

    const lat = payload.data_latitude;
    const lon = payload.data_longitude;
    const coords =
      lat && lon
        ? `\n<b>Coordenadas:</b> <code>${escapeHtml(lat)}, ${escapeHtml(lon)}</code>`
        : "";

    const blocos = [
      `<b>📋 BA ${numeroBo}</b>`,
      `<b>Origem:</b> ${origem} | <b>Anexos:</b> ${anexosQtd}`,
      "",
      `<b>🚨 Naturezas:</b> ${escapeHtml(motivos)}`,
      `<b>📍 Endereço:</b> ${endereco}${coords}`,
      `<b>🕒 Horários:</b> Fato: <code>${dtFact}</code> | Chegada: <code>${dtPlace}</code> | Encerramento: <code>${dtEnd}</code>`,
      "",
      `<b>🚓 Guarnição:</b> ${prefixo} (${equipe})`,
      `<b>🗺️ Setor:</b> ${setor}`,
      ...(integrantes ? [`<b>👮 Integrantes:</b> ${escapeHtml(integrantes)}`] : []),
      ...(envolvidos ? ["", `<b>👤 Envolvidos:</b>\n${envolvidos}`] : []),
      "",
      `<b>📝 Relato:</b>\n${relato}`,
      "",
      `<i>Registrado por: ${registroPor}</i>`,
    ];

    const mensagem = blocos.join("\n");
    if (mensagem.length <= 4000) return mensagem;
    return `${mensagem.slice(0, 3980)}\n... <i>(truncado)</i>`;
  }

  async function enviarMensagem(texto) {
    const url = `https://api.telegram.org/bot${TOKEN}/sendMessage`;

    const response = await undiciFetch(url, {
      method: "POST",
      dispatcher: telegramDispatcher,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: CHAT_ID,
        text: texto,
        parse_mode: "HTML",
      }),
    });

    const data = await response.json();
    if (!data.ok) {
      throw new Error(`Erro Telegram API: ${data.description}`);
    }
    return data.result;
  }

  function montarMultipartBuffer(campos, arquivos) {
    const boundary = `----SentryTelegramBoundary${Date.now().toString(16)}`;
    const partes = [];

    for (const [nome, valor] of Object.entries(campos)) {
      if (valor === undefined || valor === null) continue;
      partes.push(
        Buffer.from(
          `--${boundary}\r\n` +
          `Content-Disposition: form-data; name="${nome}"\r\n\r\n` +
          `${String(valor)}\r\n`,
          "utf8"
        )
      );
    }

    for (const arq of arquivos) {
      partes.push(
        Buffer.from(
          `--${boundary}\r\n` +
          `Content-Disposition: form-data; name="${arq.campo}"; filename="${arq.nomeArquivo}"\r\n` +
          `Content-Type: ${arq.mimeType}\r\n\r\n`,
          "utf8"
        )
      );
      partes.push(Buffer.from(arq.buffer));
      partes.push(Buffer.from("\r\n", "utf8"));
    }

    partes.push(Buffer.from(`--${boundary}--\r\n`, "utf8"));

    return {
      body: Buffer.concat(partes),
      contentType: `multipart/form-data; boundary=${boundary}`,
    };
  }

  async function postMultipartRaw(endpoint, campos, arquivos) {
    const { body, contentType } = montarMultipartBuffer(campos, arquivos);
    const url = `https://api.telegram.org/bot${TOKEN}/${endpoint}`;

    const response = await undiciFetch(url, {
      method: "POST",
      dispatcher: telegramDispatcher,
      headers: {
        "Content-Type": contentType,
        "Content-Length": String(body.length),
      },
      body,
    });

    const data = await response.json();
    if (!data.ok) {
      const err = new Error(`Erro Telegram API (${endpoint}): ${data.description}`);
      err.telegramDescription = data.description;
      throw err;
    }
    return data.result;
  }

  async function enviarAnexoTelegram({ buffer, mimeType, nomeArquivo }, caption = "") {
    if (!buffer || buffer.length === 0) {
      throw new Error("Buffer do anexo está vazio.");
    }

    const ext = extensaoPorMime(mimeType);
    const arquivoNome = nomeArquivo || `anexo.${ext}`;
    const isImagem = mimeType.startsWith("image/");

    const campos = {
      chat_id: String(CHAT_ID),
      ...(caption
        ? {
          caption: caption.slice(0, 1024),
          parse_mode: "HTML",
        }
        : {}),
    };

    const arquivo = {
      campo: isImagem ? "photo" : "document",
      nomeArquivo: arquivoNome,
      mimeType,
      buffer,
    };

    if (isImagem) {
      try {
        return await postMultipartRaw("sendPhoto", campos, [arquivo]);
      } catch (erro) {
        if (erro.telegramDescription?.includes("there is no photo in the request")) {
          console.warn("sendPhoto recusou a imagem; reenviando via sendDocument...");
          return await postMultipartRaw(
            "sendDocument",
            campos,
            [{ ...arquivo, campo: "document" }]
          );
        }
        throw erro;
      }
    }

    return await postMultipartRaw("sendDocument", campos, [arquivo]);
  }

  async function buscarNovosBAs() {
    if (typeof garantirSessao === "function") {
      await garantirSessao();
    }

    const cookies = jar ? await jar.getCookies(BASE_URL) : [];
    console.log(cookies);
    if (cookies.length === 0 && typeof garantirSessao === "function") {
      await garantirSessao();
    }
    const bas = await verificarNovasAprovacoes();
    if (!Array.isArray(bas) || bas.length === 0) {
      console.log("[Monitor BA] Nenhum BA novo.");
      return;
    }

    for (const boId of bas) {
      if (!boId) continue;

      if (boIdsEnviados.has(boId)) {
        console.log(`[Monitor BA] BO ${boId} já enviado, pulando.`);
        continue;
      }

      console.log("[Monitor BA] Buscando BO:", boId);
      const ba = await buscarBA(boId);

      console.log("[Monitor BA] Formatando e enviando ao Telegram...");
      const texto = formatarMensagemBA(ba);
      const res = await enviarMensagem(texto);
      console.log("[Monitor BA] Mensagem enviada! message_id:", res.message_id);

      const anexos = extrairAnexosBA(ba);
      console.log(`[Monitor BA] Anexos encontrados no BO ${boId}:`, anexos.length);

      for (const itemAnexo of anexos) {
        try {
          const anexo = await buscarAnexoBuffer(
            itemAnexo.attachId,
            boId,
            itemAnexo.nomeArquivo
          );
          const resEnviarAnexo = await enviarAnexoTelegram(
            anexo,
            `<b>BO ${boId}</b>\n${anexo.nomeArquivo || "Anexo encaminhado"}`
          );
          console.log("[Monitor BA] Anexo enviado! message_id:", resEnviarAnexo.message_id);
        } catch (erroAnexo) {
          console.error(
            `[Monitor BA] Erro ao enviar anexo ${itemAnexo.attachId} do BO ${boId}:`,
            erroAnexo.message
          );
        }
      }

      boIdsEnviados.add(boId);
      await esperar(400);
    }
  }

  function iniciarPollingMonitorBAs(intervaloMs = INTERVALO_MS) {
    let timer = null;
    let encerrando = false;

    const parar = () => {
      encerrando = true;
      if (timer) clearTimeout(timer);
    };

    process.once("SIGINT", parar);
    process.once("SIGTERM", parar);

    async function ciclo() {
      if (encerrando) return;

      const inicio = new Date().toLocaleTimeString("pt-BR");
      console.log(`\n--- [${inicio}] Verificando novos BAs (Telegram) ---`);

      try {
        await buscarNovosBAs();
      } catch (erro) {
        const status = erro.response?.status;
        console.error(
          "[Monitor BA] Erro no ciclo:",
          status || erro.code || "",
          erro.message
        );
        if ((status === 401 || status === 403) && typeof garantirSessao === "function") {
          try {
            await garantirSessao(true);
          } catch (reloginErro) {
            console.error("[Monitor BA] Falha ao renovar sessão:", reloginErro.message);
          }
        }
      }

      if (encerrando) return;
      const prox = new Date(Date.now() + intervaloMs).toLocaleTimeString("pt-BR");
      console.log(`[Monitor BA] Próxima verificação às ${prox} (em 5 min).`);
      timer = setTimeout(ciclo, intervaloMs);
    }

    // Aguarda 5s após o boot para o login inicial do servidor concluir primeiro
    timer = setTimeout(ciclo, 5000);
  }

  return {
    buscarNovosBAs,
    iniciarPollingMonitorBAs,
  };
}

module.exports = {
  criarMonitorBAs,
};