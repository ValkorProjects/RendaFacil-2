import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import vue from '@vitejs/plugin-vue'
import { createSSRApp, h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { createServer } from 'vite'

// RF-14: the result card of the Home, rendered with the real engine and the real store helpers.
const server = await createServer({
  configFile: false,
  plugins: [vue()],
  server: { middlewareMode: true, watch: null, hmr: false },
  resolve: { alias: { '@': fileURLToPath(new URL('../src', import.meta.url)) } },
})
after(() => server.close())

const { default: TaxEstimateCard } = await server.ssrLoadModule(
  '/src/components/TaxEstimateCard.vue',
)
const { buildPayrollRows, emptyHousehold, estimateTax, pendingReasons } =
  await server.ssrLoadModule('/src/stores/income.ts')
const { formatCurrency } = await server.ssrLoadModule('/src/utils/currency.ts')

// Visible text, with the currency's non-breaking space made plain.
const text = (html) =>
  html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;| /g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
const money = (centavos) => formatCurrency(centavos).replace(/ /g, ' ')

let nextId = 1
const income = (fields) => ({
  id: nextId++,
  category: 'clt',
  inss: '',
  irrf: '',
  dependentId: null,
  ...fields,
})
const household = (fields = {}) => ({ ...emptyHousehold(), ...fields })
const childrenWithoutIncome = (count) =>
  Array.from({ length: count }, (_, index) => ({
    id: 100 + index,
    apelido: `Filho ${index + 1}`,
    relacao: 'filho_enteado',
    em_outra_declaracao: false,
    teve_renda_propria: false,
  }))
const alimony = (valor_centavos) => ({
  id: 200,
  categoria: 'pensao',
  tipo: 'pensao_alimenticia',
  beneficiario: 'outra',
  dependente_id: null,
  recebedor: 'Ana',
  pensao_iniciou_em_2026: false,
  valor_centavos,
  reembolso_centavos: 0,
  base_legal_ok: true,
  data: '2026-12-31',
  descricao: '',
})

// What the Home passes to the card: the estimate, the monthly rows and the pending reasons.
const renderHome = async (incomes, home = household(), expectedStatements = 1) => {
  const registrations = [{ id: 1, incomes }]
  const estimate = estimateTax(registrations, home)
  const props = {
    estimate,
    payroll: buildPayrollRows(registrations, home),
    pending: pendingReasons(registrations, home, expectedStatements),
  }
  return {
    estimate,
    html: await renderToString(createSSRApp({ render: () => h(TaxEstimateCard, props) })),
  }
}

// F1: 6.500,00 a month, INSS 711,51, IRRF 248,42, two children without income, alimony 800,00.
const F1 = () =>
  renderHome(
    [income({ amount: 'R$ 6.500,00', inss: 'R$ 711,51', irrf: 'R$ 248,42' })],
    household({ dependents: childrenWithoutIncome(2), expenses: [alimony(960_000)] }),
  )
// F2: 6.000,00 a month, INSS 641,51, IRRF 385,10, no deductions.
const F2 = () =>
  renderHome([income({ amount: 'R$ 6.000,00', inss: 'R$ 641,51', irrf: 'R$ 385,10' })])

test('F1: tax due of R$ 383,37 in the complete model, with what was due and withheld', async () => {
  const { html } = await F1()
  const visible = text(html)

  assert.match(visible, /Imposto a pagar estimado: R\$ 383,37/)
  assert.match(visible, /Imposto devido R\$ 3\.364,41 · já descontado na fonte R\$ 2\.981,04/)
  assert.match(visible, /Renda tributável do ano: R\$ 78\.000,00/)
  assert.match(
    visible,
    /Modelo recomendado: completo \. No outro modelo, o imposto devido seria R\$ 5\.280,46/,
  )
  assert.doesNotMatch(visible, /Faltam R\$/)
  assert.match(visible, /Estimativa completa/)
  assert.match(
    visible,
    /Estimativa\. Não substitui a declaração oficial nem a orientação de um contador\./,
  )
})

test('F2: refund of R$ 1.234,19 in the simplified model, with the deductions still missing', async () => {
  const visible = text((await F2()).html)

  assert.match(visible, /Restituição estimada: R\$ 1\.234,19/)
  assert.match(visible, /Modelo recomendado: simplificado/)
  assert.match(visible, /Faltam R\$ 6\.701,88 em deduções para o modelo completo valer a pena\./)
})

test('"Ver o cálculo" shows the engine numbers for both models, without math of its own', async () => {
  for (const render of [F1, F2]) {
    const { estimate, html } = await render()
    const result = estimate.result
    const rows = Object.fromEntries(
      [...html.matchAll(/<tr[^>]*>\s*<th scope="row"[^>]*>([\s\S]*?)<\/th>([\s\S]*?)<\/tr>/g)].map(
        ([, header, cells]) => [
          text(header),
          [...cells.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map(([, cell]) => text(cell)),
        ],
      ),
    )
    const both = (centavos) => [money(centavos), money(centavos)]
    const models = (field, prefix = '') => [
      prefix + money(result.completo[field]),
      prefix + money(result.simplificado[field]),
    ]

    assert.deepEqual(rows['Rendimentos tributáveis'], both(result.rendimentos))
    assert.deepEqual(rows['INSS'], [money(result.totalPrevidencia), '—'])
    assert.deepEqual(rows['Dependentes'], [money(result.deducaoDependentes), '—'])
    assert.deepEqual(rows['Pensão alimentícia'], [money(result.totalPensoes), '—'])
    assert.deepEqual(rows['Saúde'], [money(result.totalSaude), '—'])
    assert.deepEqual(rows['Educação'], [money(result.totalEducacao), '—'])
    assert.deepEqual(rows['Desconto simplificado (20%, até R$ 17.640,00)'], [
      '—',
      money(result.simplificado.deducoes),
    ])
    assert.deepEqual(rows['Total de deduções'], models('deducoes'))
    assert.deepEqual(rows['Base de cálculo'], models('base'))
    assert.deepEqual(rows['Imposto pela tabela'], models('impostoTabela'))
    assert.deepEqual(rows['Redução (Lei 15.270/2025)'], models('reducao', '− '))
    assert.deepEqual(rows['Imposto devido'], models('impostoDevido'))

    const outcome = text(html.match(/<dl class="outcome"[^>]*>([\s\S]*?)<\/dl>/)[1])
    assert.ok(outcome.includes(`IR retido na fonte ${money(result.irrfRetido)}`), outcome)
    assert.ok(
      outcome.includes(`Imposto devido no modelo ${result.modelo} ${money(result.impostoDevido)}`),
      outcome,
    )
  }
})

test('says when there is nothing to pay or refund, without an amount', async () => {
  // 2.000,00 a month: below the exemption, nothing withheld.
  const visible = text((await renderHome([income({ amount: 'R$ 2.000,00' })])).html)

  assert.match(visible, /Sem imposto a pagar nem a restituir/)
  assert.doesNotMatch(visible, /Sem imposto a pagar nem a restituir:/)
})

test('lists each pending reason in the provisional status', async () => {
  const lia = { ...childrenWithoutIncome(1)[0], id: 300, apelido: 'Lia', teve_renda_propria: true }
  const { html } = await renderHome(
    [
      income({ amount: 'R$ 6.500,00', inss: 'R$ 711,51', irrf: 'R$ 248,42' }),
      income({ category: 'alugueis', amount: 'R$ 1.500,00' }),
    ],
    household({ dependents: [lia] }),
    2,
  )
  const status = text(html.match(/<div class="[^"]*\bstatus\b[^"]*"[^>]*>([\s\S]*?)<\/div>/)[1])

  assert.equal(
    status,
    'Estimativa provisória Falta lançar 1 empresa que pagou salário. ' +
      'Falta o informe de rendimentos de Lia. ' +
      'O resultado considera só salários. Você lançou: Aluguéis.',
  )
  // The status already names the rent: no second note saying the same.
  assert.doesNotMatch(text(html), /Tratado como salário/)
})

test('without the status (Rendas), a note names the income treated as salary', async () => {
  const registrations = [
    {
      id: 1,
      incomes: [
        income({ category: 'proLabore', amount: 'R$ 3.000,00' }),
        income({ category: 'aposentadoria', amount: 'R$ 2.500,00' }),
      ],
    },
  ]
  const props = {
    estimate: estimateTax(registrations, household()),
    payroll: buildPayrollRows(registrations, household()),
  }
  const visible = text(
    await renderToString(createSSRApp({ render: () => h(TaxEstimateCard, props) })),
  )

  assert.match(visible, /Tratado como salário: Aposentadoria \/ Pensão\./)
  assert.doesNotMatch(visible, /Tratado como salário: Pró-labore/)
  assert.doesNotMatch(visible, /Estimativa (completa|provisória)/)
})
