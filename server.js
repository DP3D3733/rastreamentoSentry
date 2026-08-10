const express = require("express");
const axios = require("axios");
const { CookieJar } = require("tough-cookie");
const { wrapper } = require("axios-cookiejar-support");
const FormData = require("form-data");
const {
    db,
    salvarPosicao,
    consultarRastro
} = require("./database");

const app = express();
const PORT = 3000;

app.use(express.json());
app.use(express.static("public"));

const jar = new CookieJar();

const sentry = wrapper(
    axios.create({
        baseURL: "https://sentry.procempa.com.br",
        jar,
        withCredentials: true,
        timeout: 0,
        headers: {
            "User-Agent": "Mozilla/5.0"
        }
    })
);


/* =========================================================
   LOGIN
   ========================================================= */

async function loginSentry() {

    const username = process.env.SENTRY_USERNAME;
    const password = process.env.SENTRY_PASSWORD;

    if (!username || !password) {
        throw new Error(
            "SENTRY_USERNAME e SENTRY_PASSWORD não configurados."
        );
    }

    const form = new FormData();

    form.append("client_id", "SENTRYWEB");
    form.append("username", username);
    form.append("password", password);

    const resposta = await sentry.post(
        "/keeper/login",
        form,
        {
            headers: {
                ...form.getHeaders(),
                "Accept": "application/json, text/plain, */*"
            }
        }
    );

    console.log("Login Sentry:", resposta.status);

    const cookies = await jar.getCookies(
        "https://sentry.procempa.com.br"
    );

    console.log(
        "Cookies:",
        cookies.map(cookie => cookie.key)
    );

    return resposta.data;
}


/* =========================================================
   PROCESSAMENTO DAS GUARNIÇÕES
   ========================================================= */

function processarGuarnicao(guarnicao) {

    if (
        !guarnicao ||
        guarnicao.type !== "garrison" ||
        !guarnicao.id ||
        guarnicao.latitude == null ||
        guarnicao.longitude == null
    ) {
        return;
    }

   

    salvarPosicao(guarnicao);
}



/* =========================================================
   PROCESSAMENTO DO EVENTO SSE
   ========================================================= */

function processarEventoSSE(texto) {

    /*
     * O evento que você mostrou é um JSON:
     *
     * [{"title":"...", ...}]
     *
     * Portanto tentamos interpretar o conteúdo.
     */

    try {

        const dados = JSON.parse(texto);

        if (Array.isArray(dados)) {

            for (const guarnicao of dados) {
                processarGuarnicao(guarnicao);
            }

        } else {

            processarGuarnicao(dados);
        }

    } catch (erro) {

        console.error(
            "Erro ao interpretar evento GIS:",
            erro.message
        );

        console.error("Conteúdo:", texto);
    }
}


/* =========================================================
   SSE /keeper/gis
   ========================================================= */

async function conectarGIS() {

    console.log("Conectando ao /keeper/gis...");

    const resposta = await sentry.get(
        "/keeper/gis",
        {
            responseType: "stream",
            headers: {
                "Accept": "text/event-stream",
                "Cache-Control": "no-cache",
                "Pragma": "no-cache"
            }
        }
    );

    console.log(
        "GIS conectado:",
        resposta.status
    );

    let buffer = "";

    resposta.data.on("data", chunk => {

        buffer += chunk.toString();

        /*
         * SSE separa eventos por linha em branco.
         */
        const eventos = buffer.split(/\r?\n\r?\n/);

        /*
         * Mantém o último pedaço no buffer,
         * pois pode estar incompleto.
         */
        buffer = eventos.pop();

        for (const evento of eventos) {

            const linhas = evento.split(/\r?\n/);

            const linhasData = linhas
                .filter(linha => linha.startsWith("data:"))
                .map(linha => linha.substring(5).trim());

            if (linhasData.length === 0) {
                continue;
            }

            const conteudo = linhasData.join("\n");

            processarEventoSSE(conteudo);
        }
    });

    resposta.data.on("end", () => {

        console.log(
            "Conexão GIS encerrada."
        );

        /*
         * Reconecta depois de alguns segundos.
         */
        setTimeout(() => {

            conectarGIS().catch(erro => {
                console.error(
                    "Erro ao reconectar GIS:",
                    erro.message
                );
            });

        }, 5000);
    });

    resposta.data.on("error", erro => {

        console.error(
            "Erro no stream GIS:",
            erro.message
        );

    });
}


/* =========================================================
   LOGIN + GIS
   ========================================================= */

async function iniciar() {

    try {

        await loginSentry();

        await conectarGIS();

    } catch (erro) {

        console.error(
            "Falha ao iniciar:",
            erro.response?.status,
            erro.response?.data || erro.message
        );
    }
}


/* =========================================================
   API
   ========================================================= */

app.get("/api/status", async (req, res) => {

    const cookies = await jar.getCookies(
        "https://sentry.procempa.com.br"
    );

    res.json({
        servidor: "online",
        sessao: cookies.length > 0,
        gis: "conectando/conectado",
        cookies: cookies.map(cookie => cookie.key),
        data: new Date().toISOString()
    });
});


app.get("/api/rastro", (req, res) => {

    try {

        const {
            garrisonName = "",
            inicio,
            fim
        } = req.query;

        if (!inicio || !fim) {
            return res.status(400).json({
                erro: "Informe inicio e fim."
            });
        }

        const pontos = consultarRastro(
            garrisonName.trim(),
            inicio,
            fim,
            
        );

        res.json({
            garrisonName: garrisonName.trim() || null,
            inicio,
            fim,
            quantidade: pontos.length,
            pontos
        });

    } catch (erro) {

        console.error(
            "Erro ao consultar rastro:",
            erro
        );

        res.status(500).json({
            erro: "Erro ao consultar o banco."
        });
    }
});


app.get("/api/diagnostico/memoria", (req, res) => {

    try {

        const info = db.prepare(`
            SELECT
                COUNT(*) AS total,
                MIN(data_hora) AS primeiro,
                MAX(data_hora) AS ultimo
            FROM posicoes
        `).get();

        const tamanhoDb = require("fs").statSync(
            "rastreamento.db"
        ).size;

        const tamanhoWal = require("fs").existsSync(
            "rastreamento.db-wal"
        )
            ? require("fs").statSync(
                "rastreamento.db-wal"
            ).size
            : 0;

        const intervaloHoras =
            info.primeiro && info.ultimo
                ? (
                    new Date(info.ultimo) -
                    new Date(info.primeiro)
                ) / 1000 / 60 / 60
                : 0;

        const registrosPorHora =
            intervaloHoras > 0
                ? info.total / intervaloHoras
                : 0;

        const tamanhoMedio =
            info.total > 0
                ? tamanhoDb / info.total
                : 0;

        const registrosDia =
            registrosPorHora * 24;

        const bytesDia =
            registrosDia * tamanhoMedio;

        res.json({
            registros: info.total,

            primeiroRegistro: info.primeiro,
            ultimoRegistro: info.ultimo,

            intervaloHoras:
                Number(intervaloHoras.toFixed(2)),

            registrosPorHora:
                Math.round(registrosPorHora),

            registrosPorDia:
                Math.round(registrosDia),

            tamanhoDbBytes:
                tamanhoDb,

            tamanhoDbKB:
                Number((tamanhoDb / 1024).toFixed(2)),

            tamanhoWalKB:
                Number((tamanhoWal / 1024).toFixed(2)),

            tamanhoMedioPorRegistroBytes:
                Number(tamanhoMedio.toFixed(2)),

            crescimentoEstimadoDiaMB:
                Number(
                    (bytesDia / 1024 / 1024).toFixed(2)
                ),

            crescimentoEstimadoMesMB:
                Number(
                    (bytesDia * 30 / 1024 / 1024).toFixed(2)
                ),

            crescimentoEstimadoAnoGB:
                Number(
                    (bytesDia * 365 / 1024 / 1024 / 1024).toFixed(2)
                )
        });

    } catch (erro) {

        console.error(erro);

        res.status(500).json({
            erro: erro.message
        });
    }
});


/* =========================================================
   SERVIDOR
   ========================================================= */

app.listen(PORT, () => {

    console.log("=================================");
    console.log("Servidor de rastreamento iniciado");
    console.log(`http://localhost:${PORT}`);
    console.log("=================================");

    iniciar();
});