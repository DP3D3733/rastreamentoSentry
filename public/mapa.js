const map = L.map("map").setView(
    [-30.0346, -51.2177],
    12
);

let pontos;

map.on("click", function (e) {

    limparHorariosDoRastro();

    rastroSelecionado = null;

});

const drawnItems = new L.FeatureGroup();
map.addLayer(drawnItems);

const drawControl = new L.Control.Draw({
    draw: {
        polygon: false,
        polyline: false,
        circle: false,
        marker: false,
        circlemarker: false,
        rectangle: true
    },
    edit: {
        featureGroup: drawnItems
    }
});

map.addControl(drawControl);

map.on(L.Draw.Event.CREATED, function (event) {
    const layer = event.layer;

    drawnItems.addLayer(layer);

    const bounds = layer.getBounds();

    const coordenadas = {
        norte: bounds.getNorth(),
        sul: bounds.getSouth(),
        leste: bounds.getEast(),
        oeste: bounds.getWest()
    };

    document.getElementById('norte').value = coordenadas.norte;
    document.getElementById('sul').value = coordenadas.sul;
    document.getElementById('leste').value = coordenadas.leste;
    document.getElementById('oeste').value = coordenadas.oeste;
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

    const norte =
        document
            .getElementById("norte")
            .value;

    const sul =
        document
            .getElementById("sul")
            .value;

    const leste =
        document
            .getElementById("leste")
            .value;

    const oeste =
        document
            .getElementById("oeste")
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
        fim,
        norte,
        sul,
        leste,
        oeste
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

        pontos = dados.pontos;

        const coresGuarnicoes = desenharRastro(
            dados.pontos
        );
        if (coresGuarnicoes) criarLegenda(coresGuarnicoes);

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

async function gerarRelatorio() {

    resultado.textContent = "Consultando...";

    try {
        const resposta = await fetch("/api/relatoriopassagens", {
            method: "POST",
            headers: {
                "Content-Type": "application/json"
            },
            body: JSON.stringify({ pontos })
        });

        if (!resposta.ok) {
            throw new Error(`HTTP ${resposta.status}`);
        }

        const dados = await resposta.json();
        gerarRelatorioImprimivel(dados);

    } catch (erro) {
        console.error(erro);
        resultado.textContent = "Erro ao consultar o rastro.";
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

    const coresGuarnicoes = {};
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
        coresGuarnicoes[nome] = cor;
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

    return coresGuarnicoes;
}

const legenda = L.control({ position: 'bottomright' });
function criarLegenda(coresGuarnicoes) {
    if (legenda) {
        map.removeControl(legenda);
    }

    legenda.onAdd = function () {
        const div = L.DomUtil.create('div', 'legenda');

        div.innerHTML = '<strong>Guarnições</strong>';

        for (const [garrisonName, cor] of Object.entries(coresGuarnicoes)) {
            div.innerHTML += `
            <div class="item-legenda">
                <span
                    class="cor-legenda"
                    style="background:${cor}"
                ></span>
                ${garrisonName}
            </div>
        `;
        }

        return div;
    };

    legenda.addTo(map);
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

function gerarRelatorioImprimivel(dados) {
    const relatorio = dados.relatorio || [];

    // Formatação de data e hora
    const formatarDataHora = (isoString) => {
        return new Date(isoString).toLocaleString('pt-BR');
    };

    // 1. FILTRAGEM: Mantém apenas os registros onde ocorreu mudança de rua
    const ultimasRuasPorGuarnicao = {};

    const relatorioFiltrado = relatorio.filter(item => {
        const ruaAnterior = ultimasRuasPorGuarnicao[item.guarnicao];

        // Se a guarnição mudou de rua (ou é a primeira vez que ela aparece no relatório)
        if (ruaAnterior !== item.rua) {
            ultimasRuasPorGuarnicao[item.guarnicao] = item.rua; // Atualiza a última rua registrada
            return true; // Mantém o registro
        }

        return false; // Ignora se for a mesma rua consecutiva da mesma guarnição
    });

    // Cálculo de indicadores baseados no relatório filtrado
    const totalRegistros = relatorioFiltrado.length;
    const guarnicoesUnicas = new Set(relatorioFiltrado.map(item => item.guarnicao)).size;
    const ruasUnicas = new Set(relatorioFiltrado.map(item => item.rua)).size;

    // Montagem do HTML do relatório
    const htmlContent = `
    <!DOCTYPE html>
    <html lang="pt-BR">
    <head>
      <meta charset="UTF-8">
      <title>Relatório de Troca de Vias por Guarnição</title>
      <style>
        * { box-sizing: border-box; font-family: Arial, Helvetica, sans-serif; }
        body { margin: 20px; color: #222; }
        
        /* Cabeçalho */
        .header { text-align: center; margin-bottom: 24px; border-bottom: 2px solid #333; padding-bottom: 12px; }
        .header h1 { margin: 0 0 6px 0; font-size: 20px; text-transform: uppercase; }
        .header .subtext { font-size: 12px; color: #555; }

        /* Cards informativos */
        .summary-grid { display: flex; gap: 12px; margin-bottom: 20px; }
        .card { flex: 1; border: 1px solid #ccc; padding: 10px; border-radius: 4px; text-align: center; }
        .card .title { font-size: 11px; text-transform: uppercase; color: #666; font-weight: bold; }
        .card .value { font-size: 20px; font-weight: bold; margin-top: 4px; color: #111; }

        /* Tabela */
        table { width: 100%; border-collapse: collapse; font-size: 11px; margin-top: 8px; }
        th, td { border: 1px solid #b0b0b0; padding: 6px 8px; text-align: left; }
        th { background-color: #f0f0f0; text-transform: uppercase; font-size: 10px; letter-spacing: 0.5px; }
        tr:nth-child(even) { background-color: #f9f9f9; }

        /* Configuração de Impressão / PDF */
        @media print {
          .no-print { display: none !important; }
          body { margin: 0; }
          table { page-break-inside: auto; }
          tr { page-break-inside: avoid; page-break-after: auto; }
          @page { size: A4 portrait; margin: 1.5cm; }
        }
      </style>
    </head>
    <body>
      <div class="no-print" style="text-align: right; margin-bottom: 16px;">
        <button onclick="window.print()" style="padding: 8px 16px; font-size: 14px; cursor: pointer; background: #0066cc; color: #fff; border: none; border-radius: 4px;">
          🖨️ Imprimir / Salvar PDF
        </button>
      </div>

      <div class="header">
        <h1>Relatório de Mudança de Vias por Guarnição</h1>
        <div class="subtext">Emissão: ${new Date().toLocaleString('pt-BR')}</div>
      </div>

      <div class="summary-grid">
        <div class="card">
          <div class="title">Trocas de Via Registradas</div>
          <div class="value">${totalRegistros}</div>
        </div>
        <div class="card">
          <div class="title">Guarnições Ativas</div>
          <div class="value">${guarnicoesUnicas}</div>
        </div>
        <div class="card">
          <div class="title">Vias Distintas Percorridas</div>
          <div class="value">${ruasUnicas}</div>
        </div>
      </div>

      <table>
        <thead>
          <tr>
            <th style="width: 40px;">#</th>
            <th style="width: 140px;">Horário da Mudança</th>
            <th>Guarnição / Veículo</th>
            <th>Nova Via / Logradouro</th>
            <th style="width: 160px;">Coordenadas</th>
          </tr>
        </thead>
        <tbody>
          ${relatorioFiltrado.map((item, index) => `
            <tr>
              <td>${index + 1}</td>
              <td>${formatarDataHora(item.horarioEntrada)}</td>
              <td><strong>${item.guarnicao}</strong></td>
              <td>${item.rua}</td>
              <td>${item.latitude}, ${item.longitude}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    </body>
    </html>
  `;

    // Abertura e renderização na janela de impressão
    const printWindow = window.open('', '_blank');
    printWindow.document.write(htmlContent);
    printWindow.document.close();
}


document
    .getElementById("btnConsultar")
    .addEventListener(
        "click",
        consultarRastro
    );

document
    .getElementById("btnGerarRelatorio")
    .addEventListener(
        "click",
        gerarRelatorio
    );