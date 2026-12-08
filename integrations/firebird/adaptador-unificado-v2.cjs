"use strict";

const { createFirebirdClient } = require("./client.cjs");

function exigir(condicao, codigo) {
    if (!condicao) throw new Error(codigo);
}

function numero(valor) {
    exigir(
        valor !== null &&
        valor !== undefined &&
        String(valor).trim() !== "",
        "VALOR_AUSENTE"
    );

    const n = Number(valor);

    exigir(Number.isFinite(n), "VALOR_INVALIDO");

    return n;
}

function centavos(valor) {
    return Math.round(numero(valor) * 100);
}

function iguais(a, b) {
    return a !== null &&
        a !== undefined &&
        b !== null &&
        b !== undefined &&
        String(a).trim() !== "" &&
        String(a).trim() === String(b).trim();
}

function quantidadeIgual(a, b) {
    return Math.abs(numero(a) - numero(b)) < 0.000001;
}

function consolidarPedido(resposta, v2) {

    exigir(
        resposta?.sucesso === true && resposta.pedido,
        "PEDIDO_LEGADO_INVALIDO"
    );

    const antigo = resposta.pedido;
    const novo = v2.pedido;

    exigir(
        iguais(antigo.numero, novo.PEDIDO),
        "PEDIDO_DIVERGENTE"
    );

    exigir(
        iguais(antigo.empresa, novo.COD_EMPRESA),
        "EMPRESA_DIVERGENTE"
    );

    exigir(
        iguais(antigo.cliente?.codigo, novo.CODIC),
        "CLIENTE_DIVERGENTE"
    );

    exigir(
        centavos(antigo.valores.total) ===
        centavos(v2.validacao.totalPedido),
        "TOTAL_PEDIDO_DIVERGENTE"
    );

    exigir(
        Array.isArray(antigo.itens) &&
        Array.isArray(v2.itens) &&
        antigo.itens.length > 0 &&
        antigo.itens.length === v2.itens.length,
        "QUANTIDADE_ITENS_DIVERGENTE"
    );

    const mapa = new Map();

    for (const item of v2.itens) {

        const chave = String(item.ITEM);

        exigir(
            !mapa.has(chave),
            "ITEM_V2_DUPLICADO"
        );

        mapa.set(chave, item);
    }

    const utilizados = new Set();

    const itens = antigo.itens.map(item => {

        const chave = String(item.item);

        exigir(
            !utilizados.has(chave),
            "ITEM_LEGADO_DUPLICADO"
        );

        utilizados.add(chave);

        const atual = mapa.get(chave);

        exigir(atual, "ITEM_NAO_LOCALIZADO");

        exigir(
            iguais(item.codigoProduto, atual.PRODUTO),
            "PRODUTO_DIVERGENTE"
        );

        exigir(
            quantidadeIgual(item.quantidade, atual.QTDE),
            "QUANTIDADE_DIVERGENTE"
        );

        exigir(
            iguais(item.unidade, atual.UND),
            "UNIDADE_DIVERGENTE"
        );

        exigir(
            centavos(item.valorTotal) ===
            centavos(atual.VTOTAL),
            "VALOR_ITEM_DIVERGENTE"
        );

        exigir(
            quantidadeIgual(
                item.valorUnitario,
                atual.VUNIT
            ),
            "VALOR_UNITARIO_DIVERGENTE"
        );

        if (
            item.quantidadePecas != null ||
            atual.QTDE_PC != null
        ) {
            exigir(
                quantidadeIgual(
                    item.quantidadePecas,
                    atual.QTDE_PC
                ),
                "QUANTIDADE_PECAS_DIVERGENTE"
            );
        }

        return {
            ...item,

            lancamentoSic: atual.SEQLANC,

            valorTotalEfetivo: atual.VTOT_GERAL,

            acrescimo: atual.VR_ACRESCIMO,

            desconto: atual.VR_DESCONTO,

            ipi: atual.VR_IPI,

            frete: atual.VR_FRETE,

            dataPrevistaEntrega: atual.DT_PREV_ENTREGA,

            controlaOrdemProducao:
                atual.CONTROLA_ORD_PRODUCAO,

            pcp: atual.pcp || null
        };
    });

    exigir(
        v2.validacao.itensConferem === true &&
        v2.validacao.parcelasConferem === true,
        "FINANCEIRO_V2_INVALIDO"
    );

    const endereco = v2.enderecoEntrega;

    exigir(
        endereco && v2.observacoes &&
        v2.cobranca && v2.datas && v2.pcp,
        "COMPLEMENTO_V2_INCOMPLETO"
    );

    const pendencias = new Set(
        Array.isArray(v2.validacao.pendencias)
            ? v2.validacao.pendencias
            : []
    );

    if (endereco.confirmado !== true) {
        pendencias.add("CONFIRMAR_ENDERECO_ENTREGA");
    }

    if (v2.observacoes.homologadas !== true) {
        pendencias.add("CONFERIR_OBSERVACOES");
    }

    const parcelas = v2.cobranca.parcelas;

    const tiposCobranca = [
        ...new Set(
            parcelas
                .map(p => p.TIPO_COBRANCA)
                .filter(Boolean)
        )
    ];

    if (
        parcelas.length === 0 ||
        parcelas.some(p => !p.TIPO_COBRANCA)
    ) {
        pendencias.add("CONFERIR_TIPO_COBRANCA");
    }

    if (!v2.datas.entrega) {
        pendencias.add("CONFERIR_DATA_ENTREGA");
    }

    const pedido = {
        ...antigo,

        tipoVendaCodigo: String(v2.pedido.TIPOV ?? '').trim() || antigo.tipoVendaCodigo,

        dataEntrega: v2.datas.entrega,

        itens,

        quantidadeItens: itens.length,

        enderecoEntregaResolucao: endereco,

        enderecoEntregaConfirmado:
            endereco.confirmado === true,

        enderecoEntrega:
            endereco.confirmado === true
                ? endereco.dados
                : null,

        tipoCobranca:
            tiposCobranca.join(" / ") || null,

        cobranca: v2.cobranca,

        observacoes: v2.observacoes,

        pcp: v2.pcp,

        valores: {
            ...antigo.valores,

            totalEfetivo: v2.validacao.totalPedido,

            totalItensEfetivo: v2.validacao.totalItens,

            totalParcelas: v2.validacao.totalParcelas
        }
    };

    return {
        sucesso: true,

        pedido,

        validacao: {
            ...resposta.validacao,

            valido: true,

            avisos: [],

            validacaoLegada: resposta.validacao,

            financeiroV2: true,

            identidadeConferida: true,

            itensConferem: true,

            parcelasConferem: true,

            pendencias: [...pendencias],

            aptoParaAceite: false
        },

        integracaoV2: {
            versao: "2.0-rc1",

            modo: "HOMOLOGACAO",

            transacaoV2: v2.metadados.transacao,

            fontesEmTransacoesDistintas: true
        }
    };
}

async function consultarConsolidado(numeroPedido, options = {}) {

    const codigo = String(numeroPedido);

    exigir(
        /^[1-9]\d{0,8}$/.test(codigo),
        "PEDIDO_INVALIDO"
    );

    const fetchRequest = options.fetchRequest || fetch;
    const fonteV2 = createFirebirdClient(options.env || process.env, fetchRequest);

    const resposta = await fetchRequest(
        `http://127.0.0.1:3101/api/pedidos/${codigo}`,
        {
            signal: AbortSignal.timeout(30000),
            redirect: "error",
            cache: "no-store"
        }
    );

    exigir(
        resposta.ok,
        `API_LEGADA_HTTP_${resposta.status}`
    );

    const antigo = await resposta.json();

    const v2 = await fonteV2.consultarFonteAceiteV2(codigo);

    return consolidarPedido(antigo, v2);
}

module.exports = {
    consolidarPedido,
    consultarConsolidado
};
