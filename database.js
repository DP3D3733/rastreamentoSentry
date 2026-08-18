const DISTANCIA_MINIMA_METROS = 20;
const TEMPO_MAXIMO_SEM_REGISTRO_MS = 2 * 60 * 1000;

const ultimaPosicao = new Map();

const Database = require("better-sqlite3");
const path = require("path");

const caminhoBanco = path.join(
    __dirname,
    "rastreamento.db"
);

const db = new Database(caminhoBanco);

db.pragma("journal_mode = WAL");

db.exec(`
    CREATE TABLE IF NOT EXISTS posicoes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,

        garrison_id TEXT,
        garrison_name TEXT,

        latitude REAL,
        longitude REAL,

        data_hora TEXT,

        battery REAL,
        garrison_type TEXT,

        nature TEXT,
        dispatch_id INTEGER,
        activity INTEGER
    )
`);

db.exec(`
    CREATE INDEX IF NOT EXISTS idx_posicoes_garrison_data
    ON posicoes(garrison_id, data_hora)
`);


const inserirPosicao = db.prepare(`
    INSERT INTO posicoes (
        garrison_id,
        garrison_name,
        latitude,
        longitude,
        data_hora,
        battery,
        garrison_type,
        nature,
        dispatch_id,
        activity
    )
    VALUES (
        @garrisonId,
        @garrisonName,
        @latitude,
        @longitude,
        @dataHora,
        @battery,
        @garrisonType,
        @nature,
        @dispatchId,
        @activity
    )
`);


function salvarPosicao(guarnicao) {

    const details =
        guarnicao.details || {};

    const garrisonName =
        guarnicao.title ?? null;

    const latitude =
        Number(guarnicao.latitude);

    const longitude =
        Number(guarnicao.longitude);

    const dataHora =
        guarnicao.date ?? null;


    if (
        !garrisonName ||
        !Number.isFinite(latitude) ||
        !Number.isFinite(longitude) ||
        !dataHora
    ) {
        return false;
    }


    /*
     * Informações operacionais atuais
     */

    const nature =
        details.nature || null;

    const dispatchId =
        details.dispatchId ?? null;

    const activity =
        details.activity ? 1 : 0;


    /*
     * Última posição efetivamente gravada
     * dessa guarnição.
     */

    const anterior =
        ultimaPosicao.get(garrisonName);


    /*
     * Primeira posição.
     */

    if (!anterior) {

        inserirPosicao.run({

            garrisonId:
                guarnicao.id ?? null,

            garrisonName,

            latitude,
            longitude,

            dataHora,

            battery:
                guarnicao.battery ?? null,

            garrisonType:
                guarnicao.garrisonType ?? null,

            nature,
            dispatchId,
            activity
        });


        ultimaPosicao.set(
            garrisonName,
            {
                latitude,
                longitude,
                dataHora,
                nature,
                dispatchId,
                activity
            }
        );


        return true;
    }


    /*
     * Distância desde o último registro salvo.
     */

    const distancia =
        distanciaMetros(
            anterior.latitude,
            anterior.longitude,
            latitude,
            longitude
        );


    /*
     * Tempo desde o último registro salvo.
     */

    const tempoAtual =
        new Date(dataHora).getTime();

    const tempoAnterior =
        new Date(anterior.dataHora).getTime();

    const tempoDecorrido =
        tempoAtual - tempoAnterior;


    /*
     * Verifica mudança operacional.
     *
     * A comparação usa String para evitar
     * diferenças entre 9626 e "9626".
     */

    const mudouNatureza =
        nature !== anterior.nature;

    const mudouDispatch =
        String(dispatchId ?? "") !==
        String(anterior.dispatchId ?? "");

    const mudouActivity =
        activity !== anterior.activity;


    /*
     * Decide se deve gravar.
     */

    const deveGravar =
        distancia >= DISTANCIA_MINIMA_METROS ||
        tempoDecorrido >= TEMPO_MAXIMO_SEM_REGISTRO_MS ||
        mudouNatureza ||
        mudouDispatch ||
        mudouActivity;


    if (!deveGravar) {

        return false;
    }

    console.log(
        `[GIS] ${garrisonName} | ` +
        `${latitude}, ${longitude} | ` +
        `${dataHora} - ${distancia}`
    );


    /*
     * Grava.
     */

    inserirPosicao.run({

        garrisonId:
            guarnicao.id ?? null,

        garrisonName,

        latitude,
        longitude,

        dataHora,

        battery:
            guarnicao.battery ?? null,

        garrisonType:
            guarnicao.garrisonType ?? null,

        nature,
        dispatchId,
        activity
    });


    /*
     * Atualiza a referência.
     *
     * IMPORTANTE:
     * guardamos somente posições que realmente
     * foram persistidas no banco.
     */

    ultimaPosicao.set(
        garrisonName,
        {
            latitude,
            longitude,
            dataHora,
            nature,
            dispatchId,
            activity
        }
    );


    return true;
}


/*
 * Consulta o histórico de uma guarnição
 */

const consultarRastroStmt = db.prepare(`
    SELECT
        id,
        garrison_id AS garrisonId,
        garrison_name AS garrisonName,
        latitude,
        longitude,
        data_hora AS dataHora,
        battery,
        garrison_type AS garrisonType
    FROM posicoes
    WHERE garrison_name LIKE ?
      AND data_hora >= ?
      AND data_hora <= ?
      AND longitude BETWEEN ? AND ?
      AND latitude BETWEEN ? AND ?
    ORDER BY data_hora ASC
`);


function consultarRastro(
    garrisonName,
    inicio,
    fim,
    norte,
    sul,
    leste,
    oeste
) {

    const campos = `
        SELECT
            id,
            garrison_id AS garrisonId,
            garrison_name AS garrisonName,
            latitude,
            longitude,
            data_hora AS dataHora,
            battery,
            garrison_type AS garrisonType,
            nature,
            dispatch_id AS dispatchId,
            activity
        FROM posicoes
    `;

    if (garrisonName) {

        const stmt = db.prepare(`
            ${campos}
            WHERE garrison_name LIKE ?
              AND data_hora >= ?
              AND data_hora <= ?
              AND latitude BETWEEN ? AND ?
              AND longitude BETWEEN ? AND ?
            ORDER BY data_hora ASC
        `);

        return stmt.all(
            `${garrisonName}%`,
            inicio,
            fim,
            sul,
            norte,
            oeste,
            leste
        );
    }

    const stmt = db.prepare(`
        ${campos}
        WHERE data_hora >= ?
          AND data_hora <= ?
          AND latitude BETWEEN ? AND ?
          AND longitude BETWEEN ? AND ?
        ORDER BY data_hora ASC
    `);
    console.log(sul,
        norte,
        oeste,
        leste);
    return stmt.all(
        inicio,
        fim,
        sul,
        norte,
        oeste,
        leste
    );
}

function distanciaMetros(lat1, lon1, lat2, lon2) {

    const R = 6371000;
    const rad = Math.PI / 180;

    const dLat = (lat2 - lat1) * rad;
    const dLon = (lon2 - lon1) * rad;

    const a =
        Math.sin(dLat / 2) ** 2 +
        Math.cos(lat1 * rad) *
        Math.cos(lat2 * rad) *
        Math.sin(dLon / 2) ** 2;

    const c =
        2 * Math.atan2(
            Math.sqrt(a),
            Math.sqrt(1 - a)
        );

    return R * c;
}



module.exports = {
    db,
    salvarPosicao,
    consultarRastro
};