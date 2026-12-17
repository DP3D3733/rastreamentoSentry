const express = require("express");
const axios = require("axios");
const { CookieJar } = require("tough-cookie");
const { wrapper } = require("axios-cookiejar-support");
const FormData = require("form-data");
const dotenv = require("dotenv");
const path = require("path");
const fs = require("fs");
const archiver = require("archiver");


dotenv.config({
    path: path.join(__dirname, ".env")
});

const { criarMonitorBAs } = require("./envioBAsTelegram");

const {
    db,
    salvarPosicao,
    consultarRastro
} = require("./database");

const {
    gerarRelatorioOffline,
} = require("./gerarRelatorio");

const app = express();
const PORT = 3000;

app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ limit: '50mb', extended: true }));
app.use(
    express.static(
        path.join(__dirname, "public")
    )
);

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
async function garantirLoginSentry(forcar = false) {
    if (loginEmAndamento) {
        return;
    }

    if (!forcar) {
        const cookies = await jar.getCookies("https://sentry.procempa.com.br");
        if (cookies.length > 0) {
            return;
        }
    }

    loginEmAndamento = true;

    try {
        await loginSentry();
    } finally {
        loginEmAndamento = false;
    }
}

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
let reconectandoGIS = false;
let loginEmAndamento = false;

async function garantirLoginSentry() {

    if (loginEmAndamento) {
        return;
    }

    loginEmAndamento = true;

    try {

        await loginSentry();

    } finally {

        loginEmAndamento = false;

    }
}


async function conectarGIS() {

    console.log(
        "Conectando ao /keeper/gis..."
    );

    try {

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

            const eventos =
                buffer.split(/\r?\n\r?\n/);

            buffer = eventos.pop();

            for (const evento of eventos) {

                const linhas =
                    evento.split(/\r?\n/);

                const linhasData =
                    linhas
                        .filter(linha =>
                            linha.startsWith("data:")
                        )
                        .map(linha =>
                            linha.substring(5).trim()
                        );

                if (
                    linhasData.length === 0
                ) {
                    continue;
                }

                const conteudo =
                    linhasData.join("\n");

                processarEventoSSE(
                    conteudo
                );

            }

        });

        resposta.data.on("end", () => {

            console.log(
                "Conexão GIS encerrada."
            );

            reconectarGIS();

        });

        resposta.data.on("aborted", () => {

            console.log(
                "Stream GIS abortado."
            );

            reconectarGIS();

        });

        resposta.data.on("error", erro => {

            console.error(
                "Erro no stream GIS:",
                erro.message
            );

            reconectarGIS();

        });

    } catch (erro) {

        const status =
            erro.response?.status;

        console.error(
            "Erro ao conectar GIS:",
            status || erro.code,
            erro.message
        );

        if (
            status === 401 ||
            status === 403
        ) {

            console.log(
                "Sessão Sentry inválida. Fazendo novo login..."
            );

            try {

                await garantirLoginSentry();

                console.log(
                    "Login renovado. Reconectando GIS..."
                );

                await conectarGIS();

                return;

            } catch (loginErro) {

                console.error(
                    "Erro ao renovar sessão:",
                    loginErro.message
                );

            }

        }

        reconectarGIS();

    }

}



function reconectarGIS() {

    if (reconectandoGIS) {
        return;
    }

    reconectandoGIS = true;

    console.log("Reconectando GIS em 5 segundos...");

    setTimeout(async () => {

        try {

            await conectarGIS();

        } catch (erro) {

            console.error(
                "Erro ao reconectar GIS:",
                erro.message
            );

            reconectandoGIS = false;

            reconectarGIS();

            return;
        }

        reconectandoGIS = false;

    }, 5000);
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
   BACKUP
   ========================================================= */

const BACKUP_INTERVAL_HOURS =
    Number(process.env.BACKUP_INTERVAL_HOURS) || 6;

const BACKUP_MAX_FILES =
    Number(process.env.BACKUP_MAX_FILES) || 10;

const BACKUP_PATH_LOCAL =
    process.env.BACKUP_PATH_LOCAL ||
    path.join(__dirname, "backup");

const BACKUP_PATH_REDE =
    process.env.BACKUP_PATH_REDE ||
    "\\\\pmpa-fs3\\smseg_cggm$\\COMANDO";


async function realizarBackup() {

    const inicio = Date.now();

    let arquivoDbTemporario = null;
    let arquivoZip = null;

    try {

        fs.mkdirSync(BACKUP_PATH_LOCAL, {
            recursive: true
        });

        const agora = new Date();

        const timestamp =
            `${agora.getFullYear()}-` +
            `${String(agora.getMonth() + 1).padStart(2, "0")}-` +
            `${String(agora.getDate()).padStart(2, "0")}_` +
            `${String(agora.getHours()).padStart(2, "0")}-` +
            `${String(agora.getMinutes()).padStart(2, "0")}-` +
            `${String(agora.getSeconds()).padStart(2, "0")}`;

        arquivoDbTemporario = path.join(
            BACKUP_PATH_LOCAL,
            `rastreamento_${timestamp}.db`
        );

        arquivoZip = path.join(
            BACKUP_PATH_LOCAL,
            `rastreamento_${timestamp}.zip`
        );

        console.log(
            `Iniciando backup: ${arquivoZip}`
        );

        // =====================================================
        // 1. Faz backup consistente do SQLite
        // =====================================================

        await db.backup(arquivoDbTemporario);

        console.log(
            "Banco SQLite copiado."
        );

        // =====================================================
        // 2. Compacta o banco
        // =====================================================

        await new Promise((resolve, reject) => {

            const output = fs.createWriteStream(
                arquivoZip
            );

            const archive = archiver("zip", {
                zlib: {
                    level: 9
                }
            });

            output.on("close", () => {

                console.log(
                    `ZIP criado: ${archive.pointer()} bytes`
                );

                resolve();

            });

            output.on("error", reject);

            archive.on("error", reject);

            archive.pipe(output);

            archive.file(
                arquivoDbTemporario,
                {
                    name: "rastreamento.db"
                }
            );

            archive.finalize();

        });

        try {

            fs.mkdirSync(BACKUP_PATH_REDE, {
                recursive: true
            });

            const arquivoZipRede = path.join(
                BACKUP_PATH_REDE,
                path.basename(arquivoZip)
            );

            fs.copyFileSync(
                arquivoZip,
                arquivoZipRede
            );

            console.log(
                `Backup copiado para rede: ${arquivoZipRede}`
            );

        } catch (erro) {

            console.error(
                "Erro ao copiar backup para rede:",
                erro.message
            );

            // Não interrompe o backup local
            console.warn(
                "Backup local mantido normalmente."
            );
        }

        // =====================================================
        // 3. Remove o .db temporário
        // =====================================================

        if (fs.existsSync(arquivoDbTemporario)) {

            fs.unlinkSync(
                arquivoDbTemporario
            );

        }

        // =====================================================
        // 4. Remove backups antigos
        // =====================================================

        // Limpa backups locais
        limparBackupsAntigos(
            BACKUP_PATH_LOCAL,
            "LOCAL"
        );

        // Limpa backups da rede
        try {

            limparBackupsAntigos(
                BACKUP_PATH_REDE,
                "REDE"
            );

        } catch (erro) {

            console.error(
                "Erro ao limpar backups da rede:",
                erro.message
            );

        }

        const tamanho =
            fs.statSync(arquivoZip).size;

        const tempo =
            Date.now() - inicio;

        console.log(
            `Backup concluído em ${tempo} ms`
        );

        console.log(
            `Arquivo: ${arquivoZip}`
        );

        console.log(
            `Tamanho: ${(tamanho / 1024 / 1024).toFixed(2)} MB`
        );

        return arquivoZip;

    } catch (erro) {

        console.error(
            "Erro durante backup:",
            erro
        );

        // Remove arquivos incompletos

        if (
            arquivoDbTemporario &&
            fs.existsSync(arquivoDbTemporario)
        ) {
            fs.unlinkSync(
                arquivoDbTemporario
            );
        }

        if (
            arquivoZip &&
            fs.existsSync(arquivoZip)
        ) {
            fs.unlinkSync(
                arquivoZip
            );
        }

        throw erro;
    }
}

function limparBackupsAntigos(caminhoBackup, origem) {

    if (!fs.existsSync(caminhoBackup)) {
        return;
    }

    const arquivos = fs.readdirSync(caminhoBackup)
        .filter(nome =>
            /^rastreamento_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}\.zip$/
                .test(nome)
        )
        .map(nome => {

            const caminho = path.join(
                caminhoBackup,
                nome
            );

            return {
                nome,
                caminho,
                data: fs.statSync(caminho).mtimeMs
            };
        })
        .sort((a, b) =>
            b.data - a.data
        );

    const antigos = arquivos.slice(
        BACKUP_MAX_FILES
    );

    for (const arquivo of antigos) {

        try {

            fs.unlinkSync(
                arquivo.caminho
            );

            console.log(
                `Backup antigo removido [${origem}]: ${arquivo.nome}`
            );

        } catch (erro) {

            console.error(
                `Erro ao remover backup [${origem}] ${arquivo.nome}:`,
                erro.message
            );
        }
    }
}

let intervaloBackup = null;


async function iniciarBackupAutomatico() {

    try {

        await realizarBackup();

    } catch (erro) {

        console.error(
            "Erro no backup inicial:",
            erro.message
        );

    }

    const intervaloMs =
        BACKUP_INTERVAL_HOURS *
        60 *
        60 *
        1000;

    intervaloBackup = setInterval(
        async () => {

            try {

                await realizarBackup();

            } catch (erro) {

                console.error(
                    "Falha no backup automático:",
                    erro.message
                );

            }

        },
        intervaloMs
    );

    console.log(
        `Backup automático: a cada ${BACKUP_INTERVAL_HOURS} hora(s).`
    );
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
            fim,
        } = req.query;

        const norte = req.query.norte == 0 ? 69.41409290035348 : Number(req.query.norte);
        const sul = req.query.sul == 0 ? -79.1602038450183 : Number(req.query.sul);
        const leste = req.query.leste == 0 ? 95.21181928042624 : Number(req.query.leste);
        const oeste = req.query.oeste == 0 ? -184.5915951087344 : Number(req.query.oeste);
        if (!inicio || !fim) {
            return res.status(400).json({
                erro: "Informe inicio e fim."
            });
        }

        const pontos = consultarRastro(
            garrisonName.trim(),
            inicio,
            fim,
            norte,
            sul,
            leste,
            oeste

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

app.post("/api/relatoriopassagens", (req, res) => {

    try {

        const {
            pontos
        } = req.body;

        const relatorio = gerarRelatorioOffline(
            pontos
        );

        res.json({
            relatorio
        });

    } catch (erro) {

        console.error(
            "Erro ao gerar relatório:",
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

app.get("/api/backups", (req, res) => {

    try {

        if (!fs.existsSync(BACKUP_PATH_LOCAL)) {

            return res.json([]);

        }

        const backups = fs.readdirSync(
            BACKUP_PATH_LOCAL
        )
            .filter(nome =>
                nome.endsWith(".zip")
            )
            .map(nome => {

                const caminho = path.join(
                    BACKUP_PATH_LOCAL,
                    nome
                );

                const stat =
                    fs.statSync(caminho);

                return {
                    nome,
                    tamanhoBytes: stat.size,
                    tamanhoMB:
                        Number(
                            (
                                stat.size /
                                1024 /
                                1024
                            ).toFixed(2)
                        ),
                    data:
                        stat.mtime
                };

            })
            .sort(
                (a, b) =>
                    new Date(b.data) -
                    new Date(a.data)
            );

        res.json(backups);

    } catch (erro) {

        console.error(
            "Erro ao listar backups:",
            erro
        );

        res.status(500).json({
            erro: erro.message
        });

    }

});

app.get("/api/backups/download/:arquivo", (req, res) => {

    try {

        const nomeArquivo =
            path.basename(
                req.params.arquivo
            );

        if (!nomeArquivo.endsWith(".zip")) {

            return res.status(400).json({
                erro: "Arquivo inválido."
            });

        }

        const caminho =
            path.join(
                BACKUP_PATH_LOCAL,
                nomeArquivo
            );

        if (!fs.existsSync(caminho)) {

            return res.status(404).json({
                erro: "Backup não encontrado."
            });

        }

        res.download(
            caminho,
            nomeArquivo
        );

    } catch (erro) {

        console.error(
            "Erro ao baixar backup:",
            erro
        );

        res.status(500).json({
            erro: erro.message
        });

    }

});

/* =========================================================
   SERVIDOR
   ========================================================= */
const monitorBAs = criarMonitorBAs({
    sentry,
    jar,
    garantirSessao: () => garantirLoginSentry(true),
});

app.listen(PORT, async () => {

    console.log("=================================");
    console.log("Servidor de rastreamento iniciado");
    console.log(`http://localhost:${PORT}`);
    console.log("=================================");

    monitorBAs.iniciarPollingMonitorBAs();

    iniciar();

    await iniciarBackupAutomatico();
});