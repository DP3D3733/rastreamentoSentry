const map = L.map("map").setView(
    [-30.0346, -51.2177],
    12
);

map.on("click", function () {

    limparHorariosDoRastro();

    rastroSelecionado = null;

});

L.tileLayer(
    "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",
    {
        maxZoom: 19,
        attribution: "&copy; OpenStreetMap"
    }
).addTo(map);


let linhaRastro = null;
let marcadorInicio = null;
let marcadorFim = null;
let eventosAtividade = [];



async function consultarRastro() {

    const garrisonName =
        document
            .getElementById("garrisonName")
            .value
            .trim();

    const inicio =
        document
            .getElementById("inicio")
            .value;

    const fim =
        document
            .getElementById("fim")
            .value;

    const resultado =
        document.getElementById("resultado");


    if (!inicio || !fim) {

        resultado.textContent =
            "Preencha todos os campos.";

        return;
    }


    resultado.textContent =
        "Consultando...";


    const params = new URLSearchParams({
        garrisonName,
        inicio,
        fim
    });


    try {

        const resposta = await fetch(
            `/api/rastro?${params}`
        );


        if (!resposta.ok) {

            throw new Error(
                `HTTP ${resposta.status}`
            );
        }


        const dados =
            await resposta.json();


        desenharRastro(
            dados.pontos
        );
        console.log("Pontos recebidos:", dados.pontos);

        console.log(
            "Pontos com atividade:",
            dados.pontos.filter(p => Number(p.activity) === 1)
        );
        const atividades =
            detectarAtividades(
                dados.pontos
            );

        desenharAtividades(
            atividades
        );


        resultado.textContent =
            `${dados.quantidade} posições encontradas.`;


    } catch (erro) {

        console.error(erro);

        resultado.textContent =
            "Erro ao consultar o rastro.";
    }
}


let rastros = [];
let marcadores = [];
let pontosTemporarios = [];
let modoInspecao = false;

// Cores disponíveis para os rastros
const cores = [
    "#e74c3c",
    "#3498db",
    "#2ecc71",
    "#f1c40f",
    "#9b59b6",
    "#e67e22",
    "#1abc9c",
    "#34495e",
    "#e91e63",
    "#795548"
];

function limparHorariosDoRastro() {

    pontosTemporarios.forEach(
        marcador => map.removeLayer(marcador)
    );

    pontosTemporarios = [];
}


function desenharRastro(pontos) {

    // Remove rastros anteriores
    rastros.forEach(rastro => {
        map.removeLayer(rastro);
    });

    rastros = [];

    // Remove marcadores anteriores
    marcadores.forEach(marcador => {
        map.removeLayer(marcador);
    });

    marcadores = [];


    if (!pontos.length) {
        return;
    }


    /*
     * Agrupa os pontos pelo nome da guarnição
     */

    const grupos = {};

    for (const ponto of pontos) {

        const nome =
            ponto.garrisonName || "Desconhecida";

        if (!grupos[nome]) {
            grupos[nome] = [];
        }

        grupos[nome].push(ponto);
    }


    /*
     * Cria um rastro para cada guarnição
     */

    const limites = [];

    let indiceCor = 0;


    for (const [nome, pontosGuarnicao] of
        Object.entries(grupos)) {

        // Garante ordem cronológica
        pontosGuarnicao.sort(
            (a, b) =>
                new Date(a.dataHora) -
                new Date(b.dataHora)
        );


        const coordenadas =
            pontosGuarnicao.map(ponto => [
                Number(ponto.latitude),
                Number(ponto.longitude)
            ]);


        if (!coordenadas.length) {
            continue;
        }


        const cor =
            cores[indiceCor % cores.length];

        indiceCor++;


        /*
         * Cria a linha
         */

        let rastroSelecionado = null;
        const rastro = L.polyline(
            coordenadas,
            {
                color: cor,
                weight: 6,
                opacity: 0.8
            }
        ).addTo(map);


        rastro.on("click", function (e) {

            L.DomEvent.stopPropagation(e);

            // Se clicou no mesmo rastro, remove as bandeirinhas
            if (rastroSelecionado === rastro) {

                limparHorariosDoRastro();

                rastroSelecionado = null;

                return;
            }

            // Remove bandeirinhas do rastro anterior
            limparHorariosDoRastro();

            // Seleciona este rastro
            rastroSelecionado = rastro;

            // Mostra os horários deste rastro
            mostrarHorariosDoRastro(
                pontosGuarnicao
            );
        });


        rastros.push(rastro);


        /*
         * Guarda os limites para ajustar
         * o mapa posteriormente
         */

        limites.push(
            ...coordenadas
        );


        /*
         * Primeiro ponto
         */

        const primeiro =
            pontosGuarnicao[0];

        const marcadorInicio =
            L.circleMarker(
                coordenadas[0],
                {
                    radius: 6,
                    color: cor,
                    fillColor: cor,
                    fillOpacity: 1
                }
            )
                .addTo(map)
                .bindPopup(`
                <strong>${nome}</strong><br>
                Início<br>
                ${formatarData(
                    primeiro.dataHora
                )}
            `);


        /*
         * Último ponto
         */

        const ultimo =
            pontosGuarnicao[
            pontosGuarnicao.length - 1
            ];


        const marcadorFim =
            L.circleMarker(
                coordenadas[
                coordenadas.length - 1
                ],
                {
                    radius: 6,
                    color: cor,
                    fillColor: "#fff",
                    fillOpacity: 1,
                    weight: 3
                }
            )
                .addTo(map)
                .bindPopup(`
                <strong>${nome}</strong><br>
                Fim<br>
                ${formatarData(
                    ultimo.dataHora
                )}
            `);


        marcadores.push(
            marcadorInicio,
            marcadorFim
        );
    }


    /*
     * Ajusta o mapa para mostrar
     * todas as guarnições
     */

    if (limites.length) {

        map.fitBounds(
            L.latLngBounds(limites),
            {
                padding: [50, 50]
            }
        );
    }
}


function formatarData(data) {

    return new Date(data)
        .toLocaleString("pt-BR");
}

function detectarAtividades(pontos) {

    const atividades = [];

    /*
     * Agrupa por guarnição.
     *
     * Isso é importante porque a consulta pode
     * retornar várias guarnições ao mesmo tempo.
     */

    const grupos = {};

    for (const ponto of pontos) {

        const nome =
            ponto.garrisonName || "Desconhecida";

        if (!grupos[nome]) {
            grupos[nome] = [];
        }

        grupos[nome].push(ponto);
    }


    /*
     * Analisa cada guarnição separadamente.
     */

    for (const [garrisonName, registros] of
        Object.entries(grupos)) {

        registros.sort(
            (a, b) =>
                new Date(a.dataHora) -
                new Date(b.dataHora)
        );


        let atividadeAtual = null;


        for (const ponto of registros) {

            const ativo =
                Boolean(ponto.nature);


            /*
             * Começou uma nova atividade
             */

            if (ativo && !atividadeAtual) {

                atividadeAtual = {
                    garrisonName,

                    nature:
                        ponto.nature || "Sem natureza",

                    dispatchId:
                        ponto.dispatchId ?? null,

                    inicio:
                        ponto.dataHora,

                    fim:
                        null,

                    latitude:
                        Number(ponto.latitude),

                    longitude:
                        Number(ponto.longitude)
                };

                continue;
            }


            /*
             * Continua a atividade.
             *
             * Se o dispatch mudou ou a natureza mudou,
             * fechamos a anterior e começamos outra.
             */

            if (ativo && atividadeAtual) {

                const mudouDispatch =
                    ponto.dispatchId !==
                    atividadeAtual.dispatchId;

                const mudouNatureza =
                    ponto.nature !==
                    atividadeAtual.nature;


                if (
                    mudouDispatch ||
                    mudouNatureza
                ) {

                    atividadeAtual.fim =
                        ponto.dataHora;

                    atividades.push(
                        atividadeAtual
                    );


                    atividadeAtual = {

                        garrisonName,

                        nature:
                            ponto.nature ||
                            "Sem natureza",

                        dispatchId:
                            ponto.dispatchId ??
                            null,

                        inicio:
                            ponto.dataHora,

                        fim:
                            null,

                        latitude:
                            Number(ponto.latitude),

                        longitude:
                            Number(ponto.longitude)
                    };
                }

                continue;
            }


            /*
             * A atividade terminou.
             */

            if (!ativo && atividadeAtual) {

                atividadeAtual.fim =
                    ponto.dataHora;

                atividades.push(
                    atividadeAtual
                );

                atividadeAtual = null;
            }
        }


        /*
         * Se o período da consulta terminou
         * enquanto a atividade ainda estava ativa,
         * fechamos usando o último registro disponível.
         */

        if (atividadeAtual) {

            atividadeAtual.fim =
                registros[
                    registros.length - 1
                ].dataHora;

            atividades.push(
                atividadeAtual
            );
        }
    }


    return atividades;
}

function desenharAtividades(atividades) {

    /*
     * Remove eventos anteriores
     */

    eventosAtividade.forEach(
        marcador => map.removeLayer(marcador)
    );

    eventosAtividade = [];


    /*
     * Cria os marcadores
     */

    for (const atividade of atividades) {

        const marcador =
            L.marker([
                atividade.latitude,
                atividade.longitude
            ])
                .addTo(map);


        const inicio =
            new Date(
                atividade.inicio
            );


        const fim =
            atividade.fim
                ? new Date(atividade.fim)
                : null;


        let duracao =
            "-";


        if (fim) {

            const segundos =
                Math.floor(
                    (fim - inicio) / 1000
                );

            duracao =
                formatarDuracao(
                    segundos
                );
        }

        const dispatchLink = atividade.dispatchId
            ? `
                <a
                    href="https://sentry.procempa.com.br/web/reports/dispatch_info?id=${atividade.dispatchId}"
                    target="_blank"
                    rel="noopener noreferrer"
                >
                    ${atividade.dispatchId}
                </a>
            `
            : "-";
        marcador.bindPopup(`
            <div style="min-width:220px">

                <strong>
                    ${atividade.garrisonName}
                </strong>

                <hr>

                <b>Natureza:</b><br>
                ${atividade.nature}

                <br><br>

                <b>Despacho:</b>
                ${dispatchLink} 

                <br><br>

                <b>Início:</b><br>
                ${formatarData(
            atividade.inicio
        )}

                <br><br>

                <b>Fim:</b><br>
                ${atividade.fim
                ? formatarData(
                    atividade.fim
                )
                : "Em andamento"
            }

                <br><br>

                <b>Duração:</b>
                ${duracao}

            </div>
        `);


        eventosAtividade.push(
            marcador
        );
    }
}


function formatarDuracao(segundos) {

    const horas =
        Math.floor(segundos / 3600);

    const minutos =
        Math.floor(
            (segundos % 3600) / 60
        );

    const segundosRestantes =
        segundos % 60;


    if (horas > 0) {

        return `${horas}h ${minutos}min`;
    }


    if (minutos > 0) {

        return `${minutos}min ${segundosRestantes}s`;
    }


    return `${segundosRestantes}s`;
}


function formatarDataCurta(data) {

    return new Date(data)
        .toLocaleTimeString(
            "pt-BR",
            {
                hour: "2-digit",
                minute: "2-digit",
                second: "2-digit"
            }
        );
}

function mostrarHorariosDoRastro(pontos) {

    // Remove bandeirinhas anteriores
    pontosTemporarios.forEach(item => {
        map.removeLayer(item);
    });

    pontosTemporarios = [];


    pontos.forEach((ponto, indice) => {

        const lat = Number(ponto.latitude);
        const lng = Number(ponto.longitude);

        if (
            !Number.isFinite(lat) ||
            !Number.isFinite(lng)
        ) {
            return;
        }


        /*
         * Pequena bandeira usando HTML.
         */

        const icone = L.divIcon({

            className: "icone-horario",

            html: `
                <div class="bandeira-rastro">
                    <span class="bandeira-haste"></span>
                    <span class="bandeira-texto">
                        ${formatarDataCurta(
                ponto.dataHora
            )}
                    </span>
                </div>
            `,

            iconSize: [1, 1],

            iconAnchor: [0, 0]
        });


        const marcador =
            L.marker(
                [lat, lng],
                {
                    icon: icone,
                    interactive: true
                }
            )
                .addTo(map);


        marcador.bindPopup(`
            <strong>
                ${ponto.garrisonName || "Guarnição"}
            </strong>

            <br><br>

            <b>Horário:</b><br>
            ${formatarData(ponto.dataHora)}

            <br><br>

            <b>Latitude:</b>
            ${lat}

            <br>

            <b>Longitude:</b>
            ${lng}

            ${ponto.nature
                ? `
                        <br><br>
                        <b>Natureza:</b><br>
                        ${ponto.nature}
                    `
                : ""
            }

            ${ponto.dispatchId != null
                ? `
                        <br><br>
                        <b>Dispatch:</b>
                        ${ponto.dispatchId}
                    `
                : ""
            }
        `);


        pontosTemporarios.push(
            marcador
        );
    });
}


document
    .getElementById("btnConsultar")
    .addEventListener(
        "click",
        consultarRastro
    );