const fs = require('fs');
const { DOMParser } = require('xmldom');
const osmtogeojson = require('osmtogeojson');
const { point, featureCollection, lineString } = require('@turf/helpers');
const nearestPointOnLine = require('@turf/nearest-point-on-line').default || require('@turf/nearest-point-on-line');
const distance = require('@turf/distance').default || require('@turf/distance');
const bbox = require('@turf/bbox').default || require('@turf/bbox');
const RBush = require('rbush');

const CAMINHO_MAPA = './porto_alegre_vias.osm';

/**
 * Carrega a malha e cria uma árvore de busca espacial (R-Tree)
 */
function carregarMalhaViariaComIndice(caminhoArquivo) {
    console.log('📖 Lendo arquivo de mapa local...');
    const xmlString = fs.readFileSync(caminhoArquivo, 'utf-8');

    console.log('⚙️ Parseando XML e criando Índice Espacial R-Tree...');
    const xmlDoc = new DOMParser().parseFromString(xmlString, 'text/xml');
    const geojson = osmtogeojson(xmlDoc);

    // Garante que o construtor seja invocado corretamente
    const RBushClass = RBush.default || RBush;
    const tree = new RBushClass();
    const itensParaIndice = [];

    geojson.features.forEach((f) => {
        if (!f.geometry) return;

        const props = f.properties || {};
        const nomeRua = props.name || props['addr:street'] || props.ref || null;

        const processarFeature = (coords) => {
            const ls = lineString(coords, { ...props, name: nomeRua });
            const [minX, minY, maxX, maxY] = bbox(ls);

            return { minX, minY, maxX, maxY, feature: ls };
        };

        if (f.geometry.type === 'LineString') {
            itensParaIndice.push(processarFeature(f.geometry.coordinates));
        } else if (f.geometry.type === 'MultiLineString') {
            f.geometry.coordinates.forEach((coords) => {
                itensParaIndice.push(processarFeature(coords));
            });
        }
    });

    tree.load(itensParaIndice);
    console.log(`✅ Índice Espacial construído com ${itensParaIndice.length} trechos de vias!`);

    return tree;
}

/**
 * Filtra pontos com deslocamento insignificante (< 20 metros)
 */
function preFiltrarPontos(pontos, minDistanciaMetros = 60) {
    if (!pontos || pontos.length === 0) return [];

    const filtrados = [pontos[0]];
    let ultimoPonto = pontos[0];

    for (let i = 1; i < pontos.length; i++) {
        const p1 = point([ultimoPonto.longitude, ultimoPonto.latitude]);
        const p2 = point([pontos[i].longitude, pontos[i].latitude]);

        const dist = distance(p1, p2, { units: 'meters' });

        if (dist >= minDistanciaMetros) {
            filtrados.push(pontos[i]);
            ultimoPonto = pontos[i];
        }
    }

    return filtrados;
}

/**
 * Busca ultrarrápida usando a R-Tree para filtrar apenas vias próximas (~150m)
 */
function encontrarRuaMaisProximaIndice(pontoGps, treeIndex, maxDistanciaMetros = 100) {
    const lng = pontoGps.geometry.coordinates[0];
    const lat = pontoGps.geometry.coordinates[1];

    // Raio de busca aproximado em graus (0.0015 ≈ 150 metros)
    const margem = 0.0015;

    // Busca apenas as ruas que cruzam esta caixa (BBox)
    const viasCandidatas = treeIndex.search({
        minX: lng - margem,
        minY: lat - margem,
        maxX: lng + margem,
        maxY: lat + margem
    });

    if (viasCandidatas.length === 0) {
        return 'Via não identificada';
    }

    let menorDistancia = Infinity;
    let melhorRua = 'Via não identificada';

    // Testa a distância REAL apenas para as ruas candidatas (normalmente < 10 vias)
    for (const candidato of viasCandidatas) {
        try {
            const snapped = nearestPointOnLine(candidato.feature, pontoGps, { units: 'meters' });

            if (snapped.properties.dist < menorDistancia) {
                menorDistancia = snapped.properties.dist;

                if (candidato.feature.properties.name && menorDistancia <= maxDistanciaMetros) {
                    const numeroEstimado = candidato.feature.properties.housenumber || candidato.feature.properties['addr:housenumber'] || Math.round(snapped.properties.location) || '';
                    melhorRua = candidato.feature.properties.name + ' ' + numeroEstimado;
                }
            }
        } catch (e) {
            continue;
        }
    }

    return melhorRua;
}

/**
 * Função principal
 */
function gerarRelatorioOffline(pontosDoBanco) {
    const inicioCarregamento = Date.now();
    const treeIndex = carregarMalhaViariaComIndice(CAMINHO_MAPA);
    console.log(`⏱️ Tempo para montar o índice: ${((Date.now() - inicioCarregamento) / 1000).toFixed(2)}s`);

    console.log(`\n📌 Pontos recebidos do banco: ${pontosDoBanco.length}`);
    const pontosFiltrados = preFiltrarPontos(pontosDoBanco);
    console.log(`⚡ Pontos após filtragem geométrica: ${pontosFiltrados.length}`);

    console.log('\n🔍 Calculando ruas percorridas...');
    const relatorio = [];
    let ruaAtual = null;

    const inicioTempo = Date.now();

    for (const p of pontosFiltrados) {
        const pontoGps = point([p.longitude, p.latitude]);

        const nomeRua = encontrarRuaMaisProximaIndice(pontoGps, treeIndex, 100);

        if (nomeRua !== ruaAtual) {
            relatorio.push({
                rua: nomeRua,
                horarioEntrada: p.timestamp || p.dataHora,
                latitude: p.latitude,
                longitude: p.longitude,
                guarnicao: p.garrisonName
            });
            ruaAtual = nomeRua;
        }
    }

    const fimTempo = Date.now();
    console.log(`⏱️ Processamento dos pontos concluído em ${((fimTempo - inicioTempo) / 1000).toFixed(3)}s`);

    return relatorio;
}

module.exports = {
    gerarRelatorioOffline
};