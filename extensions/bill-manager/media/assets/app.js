// Formatting Utilities
function formatCurrency(value, options = {}) {
  const sign = options.signed ? (value >= 0 ? '+' : '-') : ''
  const amount = Math.abs(value)
  return `${sign}¥${amount.toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`
}

function formatCompactCurrency(value) {
  return `¥${Math.round(value).toLocaleString('zh-CN')}`
}

function formatPercent(value) {
  return `${value.toFixed(1)}%`
}

function formatMonthDay(date) {
  return `${date.getMonth() + 1}月${date.getDate()}日`
}

function formatSelectedYearLabel(year, currentYear = new Date().getFullYear()) {
  if (!year) return '今年'
  return year === currentYear ? '今年' : `${year} 年`
}

// Data Processing Logic (Reads from window.BILL_DATA)
// Claude theme category colors: warm terracotta, earthy coral, clay, sand, warm grays
const CATEGORY_COLORS = [
  '#c96442', // Terracotta Brand
  '#d97757', // Coral Accent
  '#8a503a', // Clay Brown
  '#b57c66', // Soft Terracotta
  '#a18b76', // Warm Stone
  '#5e5d59', // Olive Gray
  '#87867f', // Stone Gray
  '#b0aea5'  // Warm Silver
]

const HEADER_MAP = {
  id: '交易单号',
  counterparty: '交易对方',
  time: '交易时间',
  channel: '交易渠道',
  type: '交易类型',
  item: '商品',
  status: '当前状态',
  paymentMethod: '支付方式',
  direction: '收入/支出',
  amount: '金额(元)',
}

function fetchBillIndex() {
  if (window.BILL_DATA_ERROR) {
    throw new Error(window.BILL_DATA_ERROR)
  }
  if (!window.BILL_DATA || !window.BILL_DATA.index) {
    throw new Error('账单数据未加载')
  }
  return window.BILL_DATA.index
}

function parseIndexedFiles(index) {
  return index.bill_list
    .map((path) => {
      const match = path.match(/(\d{4})-(\d{2})\.csv$/)
      if (!match) return undefined
      return {
        path,
        year: Number(match[1]),
        month: Number(match[2]),
      }
    })
    .filter((item) => Boolean(item))
    .sort((a, b) => a.year - b.year || a.month - b.month)
}

function getAvailableYears(files) {
  return Array.from(new Set(files.map((file) => file.year))).sort((a, b) => b - a)
}

function getDefaultYear(years) {
  const currentYear = new Date().getFullYear()
  return years.includes(currentYear) ? currentYear : years[0]
}

function loadTransactionsForYear(files, year) {
  const yearFiles = files.filter((file) => file.year === year)
  const monthly = yearFiles.map((file) => {
    const csvContent = window.BILL_DATA.files[file.path] || window.BILL_DATA.files['./' + file.path] || window.BILL_DATA.files[file.path.replace('./', '')]
    if (!csvContent) {
      throw new Error(`${file.path} 读取失败，未找到静态数据`)
    }
    return parseTransactions(csvContent)
  })

  return monthly.flat().sort((a, b) => b.time.getTime() - a.time.getTime())
}

function buildDashboardData(transactions, year, previousYearTransactions = []) {
  const expenses = transactions.filter((transaction) => transaction.direction === '支出')
  const monthlyMap = new Map()
  const categoryMap = new Map()
  let totalExpense = 0

  for (const transaction of expenses) {
    const month = transaction.time.getMonth() + 1
    totalExpense += transaction.amount
    monthlyMap.set(month, (monthlyMap.get(month) ?? 0) + transaction.amount)

    const category = categoryMap.get(transaction.type) ?? { amount: 0, count: 0 }
    category.amount += transaction.amount
    category.count += 1
    categoryMap.set(transaction.type, category)
  }

  let cumulative = 0
  const months = Array.from(monthlyMap.entries())
    .sort(([a], [b]) => a - b)
    .map(([month, amount]) => {
      cumulative += amount
      return {
        month,
        label: `${month}月`,
        amount,
        cumulative,
      }
    })

  const categories = Array.from(categoryMap.entries())
    .map(([type, value], index) => ({
      type,
      amount: value.amount,
      count: value.count,
      percent: totalExpense > 0 ? (value.amount / totalExpense) * 100 : 0,
      color: CATEGORY_COLORS[index % CATEGORY_COLORS.length],
    }))
    .sort((a, b) => b.amount - a.amount)
    .map((category, index) => ({
      ...category,
      color: CATEGORY_COLORS[index % CATEGORY_COLORS.length],
    }))

  const monthCount = months.length || 1
  const peakMonth = months.reduce((peak, month) => {
    if (!peak || month.amount > peak.amount) return month
    return peak
  }, undefined)

  return {
    year,
    transactions,
    summary: {
      totalExpense,
      averageMonthlyExpense: totalExpense / monthCount,
      topCategory: categories[0],
      transactionCount: transactions.length,
      peakMonth,
    },
    months,
    cumulativeMonths: buildCumulativeMonths(expenses, previousYearTransactions.filter((transaction) => transaction.direction === '支出')),
    categories,
    recent: transactions.slice(0, 5), // show top 5 recent transactions
  }
}

function buildCumulativeMonths(expenses, previousYearExpenses) {
  const currentMonthly = sumExpensesByMonth(expenses)
  const previousMonthly = sumExpensesByMonth(previousYearExpenses)
  let cumulative = 0
  let lastYearCumulative = 0

  return Array.from({ length: 12 }, (_, index) => {
    const month = index + 1
    const amount = currentMonthly.get(month)
    const lastYearAmount = previousMonthly.get(month)
    const datum = {
      month,
      label: `${month}月`,
    }

    if (amount !== undefined) {
      cumulative += amount
      datum.amount = amount
      datum.cumulative = cumulative
    }

    if (lastYearAmount !== undefined) {
      lastYearCumulative += lastYearAmount
      datum.lastYearAmount = lastYearAmount
      datum.lastYearCumulative = lastYearCumulative
    }

    return datum
  })
}

function sumExpensesByMonth(expenses) {
  const monthly = new Map()
  for (const transaction of expenses) {
    const month = transaction.time.getMonth() + 1
    monthly.set(month, (monthly.get(month) ?? 0) + transaction.amount)
  }
  return monthly
}

function parseTransactions(csvText) {
  const rows = parseCsv(csvText.replace(/^\uFEFF/, ''))
  const [header, ...records] = rows
  if (!header) return []

  const col = (name) => header.indexOf(name)
  const required = Object.values(HEADER_MAP).map(col)
  if (required.some((index) => index < 0)) {
    throw new Error('CSV 表头不完整')
  }

  return records
    .map((row) => normalizeRow(row, col))
    .filter((row) => Boolean(row))
}

function normalizeRow(row, col) {
  const time = parseDate(row[col(HEADER_MAP.time)])
  const amount = Number.parseFloat(row[col(HEADER_MAP.amount)])
  const direction = row[col(HEADER_MAP.direction)]

  if (!time || Number.isNaN(amount) || (direction !== '收入' && direction !== '支出')) {
    return undefined
  }

  return {
    id: row[col(HEADER_MAP.id)],
    counterparty: row[col(HEADER_MAP.counterparty)] || '/',
    time,
    channel: row[col(HEADER_MAP.channel)] || '/',
    type: row[col(HEADER_MAP.type)] || '其他',
    item: row[col(HEADER_MAP.item)] || '/',
    status: row[col(HEADER_MAP.status)] || '/',
    paymentMethod: row[col(HEADER_MAP.paymentMethod)] || '/',
    direction,
    amount,
  }
}

function parseDate(value) {
  const normalizedValue = value?.trim()
  const slashDate = normalizedValue?.match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?/)
  const chineseDate = normalizedValue?.match(/^(\d{4})年(\d{1,2})月(\d{1,2})日\s+(\d{1,2}):(\d{2})(?::(\d{2}))?/)
  const match = slashDate ?? chineseDate
  if (!match) return undefined

  const [, yearText, monthText, dayText, hourText, minuteText, secondText = '0'] = match
  const [year, month, day, hour, minute, second] = [yearText, monthText, dayText, hourText, minuteText, secondText].map((part) =>
    Number(part),
  )
  return new Date(year, month - 1, day, hour, minute, second)
}

function parseCsv(text) {
  const rows = []
  let row = []
  let cell = ''
  let inQuotes = false

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i]
    const next = text[i + 1]

    if (char === '"' && inQuotes && next === '"') {
      cell += '"'
      i += 1
      continue
    }

    if (char === '"') {
      inQuotes = !inQuotes
      continue
    }

    if (char === ',' && !inQuotes) {
      row.push(cell)
      cell = ''
      continue
    }

    if ((char === '\n' || char === '\r') && !inQuotes) {
      if (char === '\r' && next === '\n') i += 1
      row.push(cell)
      if (row.some((value) => value.length > 0)) rows.push(row)
      row = []
      cell = ''
      continue
    }

    cell += char
  }

  row.push(cell)
  if (row.some((value) => value.length > 0)) rows.push(row)
  return rows
}

// Global Set to track ECharts instances for resizing
const resizeInstances = new Set()
window.addEventListener('resize', () => {
  resizeInstances.forEach(chart => {
    try {
      chart.resize()
    } catch (e) {
      console.warn('Failed to resize chart instance:', e)
    }
  })
})

// Custom SVG Icons
const Icons = {
  CalendarDays: {
    path: '<path d="M8 2v4"/><path d="M16 2v4"/><rect width="18" height="18" x="3" y="4" rx="2"/><path d="M3 10h18"/><path d="M8 14h.01"/><path d="M12 14h.01"/><path d="M16 14h.01"/><path d="M8 18h.01"/><path d="M12 18h.01"/><path d="M16 18h.01"/>'
  },
  Filter: {
    path: '<polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"/>'
  },
  WalletCards: {
    path: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M3 9h18"/><path d="M21 9v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9"/><path d="M7 15h4"/><path d="M14 15h3"/>'
  },
  ChartNoAxesCombined: {
    path: '<path d="M12 20v-8.5"/><path d="M18 20V4"/><path d="M6 20v-4"/><path d="m3 3 18 18"/>'
  },
  ChartPie: {
    path: '<path d="M21.21 15.89A10 10 0 1 1 8 2.83"/><path d="M22 12A10 10 0 0 0 12 2v10z"/>'
  },
  ReceiptText: {
    path: '<path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1z"/><path d="M14 8H8"/><path d="M16 12H8"/><path d="M13 16H8"/>'
  },
  X: {
    path: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>'
  },
  Search: {
    path: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>'
  },
  Trash2: {
    path: '<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/><line x1="10" x2="10" y1="11" y2="17"/><line x1="14" x2="14" y1="11" y2="17"/>'
  }
}

const IconComponent = {
  props: {
    name: String,
    size: {
      type: [Number, String],
      default: 16
    }
  },
  template: `
    <svg 
      xmlns="http://www.w3.org/2000/svg" 
      :width="size" 
      :height="size" 
      viewBox="0 0 24 24" 
      fill="none" 
      stroke="currentColor" 
      stroke-width="2" 
      stroke-linecap="round" 
      stroke-linejoin="round" 
      class="lucide-icon"
      v-html="iconPath"
    ></svg>
  `,
  computed: {
    iconPath() {
      return Icons[this.name]?.path || ''
    }
  }
}

// Vue Component: SummaryCard
const SummaryCard = {
  props: ['label', 'value', 'hint', 'icon', 'highlight'],
  components: { Icon: IconComponent },
  template: `
    <section class="summary-card">
      <div class="summary-card__top">
        <span>{{ label }}</span>
        <Icon :name="icon" size="18" class="summary-card__icon" aria-hidden="true" />
      </div>
      <div class="summary-card__value">{{ value }}</div>
      <div :class="['summary-card__hint', { 'summary-card__hint--highlight': highlight }]">{{ hint }}</div>
    </section>
  `
}

// Vue Component: SectionCard
const SectionCard = {
  props: ['title', 'description'],
  template: `
    <section class="section-card">
      <div class="section-card__head">
        <div class="section-card__title-wrap">
          <h2>{{ title }}</h2>
          <p>{{ description }}</p>
        </div>
        <slot name="action" />
      </div>
      <div class="section-card__body">
        <slot />
      </div>
    </section>
  `
}

// Vue Component: RecentTransactions
const RecentTransactions = {
  props: ['transactions'],
  template: `
    <div class="transactions">
      <div v-if="transactions.length === 0" class="transactions__empty">暂无交易</div>
      <div v-else v-for="transaction in transactions" :key="transaction.id" class="transaction-row">
        <div class="transaction-row__main">
          <div class="transaction-row__name" :title="transaction.counterparty">{{ transaction.counterparty }}</div>
          <div class="transaction-row__meta">{{ transaction.type }} · {{ formatMonthDay(transaction.time) }}</div>
        </div>
        <div :class="['transaction-row__amount', { 'transaction-row__amount--income': transaction.direction === '收入' }]">
          {{ formatCurrency(transaction.direction === '收入' ? transaction.amount : -transaction.amount, { signed: true }) }}
        </div>
      </div>
    </div>
  `,
  methods: {
    formatMonthDay,
    formatCurrency
  }
}

// Vue Component: DashboardHeader
const DashboardHeader = {
  props: ['selectedYear', 'years', 'yearLabel'],
  emits: ['update:selectedYear'],
  components: { Icon: IconComponent },
  template: `
    <header class="dashboard-header">
      <div class="dashboard-header__title-wrap">
        <h1>{{ yearLabel }}账单</h1>
        <p>{{ yearLabel }}累计支出与消费分类</p>
      </div>
      <div class="dashboard-header__actions">
        <label class="year-select">
          <Icon name="CalendarDays" size="16" aria-hidden="true" />
          <select
            :value="selectedYear"
            aria-label="选择年份"
            @change="$emit('update:selectedYear', Number($event.target.value))"
          >
            <option v-for="year in years" :key="year" :value="year">{{ year }} 年</option>
          </select>
        </label>
      </div>
    </header>
  `
}

// Vue Component: CategoryDonutChart (ECharts)
const CategoryDonutChart = {
  props: ['data', 'total'],
  template: `
    <div class="donut-chart">
      <div v-if="chartData.length === 0" class="chart-empty">暂无数据</div>
      <div v-else class="chart-container">
        <div class="donut-chart__visual" ref="chartRef"></div>
        <div class="donut-chart__legend">
          <div v-for="category in chartData.slice(0, 5)" :key="category.type" class="legend-row">
            <div class="legend-row__left">
              <span class="legend-row__swatch" :style="{ backgroundColor: category.color }" />
              <span class="legend-row__name">{{ category.type }}</span>
            </div>
            <span class="legend-row__percent">{{ formatPercent(category.percent) }}</span>
          </div>
        </div>
      </div>
    </div>
  `,
  setup(props) {
    const chartRef = Vue.ref(null)
    let chartInstance = null
    const compact = Vue.ref(false)
    let mediaQuery = null

    const chartData = Vue.computed(() => props.data.slice(0, 8))

    function syncCompact() {
      compact.value = Boolean(mediaQuery?.matches)
      updateChart()
    }

    function initChart() {
      if (!chartRef.value) return
      chartInstance = echarts.init(chartRef.value)
      resizeInstances.add(chartInstance)
      updateChart()
    }

    function updateChart() {
      if (!chartInstance) return
      
      const option = {
        title: {
          text: Math.round(props.total).toLocaleString('zh-CN'),
          subtext: '金额(元)合计',
          left: 'center',
          top: 'middle',
          textStyle: {
            fontSize: compact.value ? 16 : 22,
            fontWeight: '500',
            color: '#141413',
            fontFamily: 'Georgia, serif'
          },
          subtextStyle: {
            fontSize: 10,
            color: '#5e5d59',
            lineHeight: 14,
            fontFamily: 'Inter, sans-serif'
          }
        },
        tooltip: {
          trigger: 'item',
          backgroundColor: '#faf9f5',
          borderColor: '#e8e6dc',
          textStyle: { color: '#141413', fontFamily: 'Inter, sans-serif' },
          formatter: (params) => {
            return `${params.name}: ¥${Math.round(params.value).toLocaleString('zh-CN')} (${params.percent}%)`
          }
        },
        series: [
          {
            type: 'pie',
            radius: compact.value ? ['62%', '82%'] : ['68%', '86%'],
            avoidLabelOverlap: false,
            label: { show: false },
            labelLine: { show: false },
            data: chartData.value.map(c => ({
              value: c.amount,
              name: c.type,
              itemStyle: { color: c.color }
            }))
          }
        ]
      }
      
      chartInstance.setOption(option)
    }

    Vue.onMounted(() => {
      mediaQuery = window.matchMedia('(max-width: 560px)')
      syncCompact()
      mediaQuery.addEventListener('change', syncCompact)
      initChart()
    })

    Vue.onBeforeUnmount(() => {
      mediaQuery?.removeEventListener('change', syncCompact)
      if (chartInstance) {
        resizeInstances.delete(chartInstance)
        chartInstance.dispose()
      }
    })

    Vue.watch(() => [props.data, props.total], () => {
      if (chartData.value.length > 0) {
        if (!chartInstance) {
          Vue.nextTick(initChart)
        } else {
          Vue.nextTick(updateChart)
        }
      } else if (chartInstance) {
        resizeInstances.delete(chartInstance)
        chartInstance.dispose()
        chartInstance = null
      }
    }, { deep: true })

    return {
      chartRef,
      chartData,
      formatPercent
    }
  }
}

// Vue Component: CumulativeExpenseChart (ECharts)
const CumulativeExpenseChart = {
  props: ['data', 'yearLabel'],
  template: `
    <div class="line-chart">
      <div v-if="!hasData" class="chart-empty">暂无数据</div>
      <div v-else class="chart-container">
        <div ref="chartRef" class="chart-canvas"></div>
        <div class="line-chart__legend">
          <span class="legend-item">
            <span class="legend-swatch legend-swatch--current" />
            {{ yearLabel }}
          </span>
          <span class="legend-item">
            <span class="legend-swatch legend-swatch--last-year" />
            去年同期
          </span>
        </div>
      </div>
    </div>
  `,
  setup(props) {
    const chartRef = Vue.ref(null)
    let chartInstance = null

    const currentPointCount = Vue.computed(() => props.data.filter(item => item.cumulative !== undefined).length)
    const lastYearPointCount = Vue.computed(() => props.data.filter(item => item.lastYearCumulative !== undefined).length)
    const hasData = Vue.computed(() => currentPointCount.value > 0 || lastYearPointCount.value > 0)

    function initChart() {
      if (!chartRef.value) return
      chartInstance = echarts.init(chartRef.value)
      resizeInstances.add(chartInstance)
      updateChart()
    }

    function updateChart() {
      if (!chartInstance) return

      const months = props.data.map(item => item.label)
      const currentYearData = props.data.map(item => item.cumulative)
      const lastYearData = props.data.map(item => item.lastYearCumulative)
      const showCurrentArea = currentPointCount.value > 0

      const option = {
        grid: {
          top: 15,
          left: 10,
          right: 15,
          bottom: 25,
          containLabel: true
        },
        tooltip: {
          trigger: 'axis',
          backgroundColor: '#faf9f5',
          borderColor: '#e8e6dc',
          textStyle: { color: '#141413', fontFamily: 'Inter, sans-serif' },
          axisPointer: {
            type: 'line',
            lineStyle: {
              color: '#c96442',
              width: 1
            }
          },
          formatter: (params) => {
            if (!params.length) return ''
            const title = params[0].name
            const rows = params.map(p => {
              const val = p.value !== undefined && p.value !== null ? `¥${Math.round(p.value).toLocaleString('zh-CN')}` : '--'
              return `${p.seriesName}: ${val}`
            })
            return `${title}<br/>${rows.join('<br/>')}`
          }
        },
        xAxis: {
          type: 'category',
          data: months,
          boundaryGap: false,
          axisLine: { show: false },
          axisTick: { show: false },
          axisLabel: { color: '#5e5d59', margin: 10, fontFamily: 'Inter, sans-serif' }
        },
        yAxis: {
          type: 'value',
          axisLine: { show: false },
          axisTick: { show: false },
          splitLine: {
            lineStyle: { color: '#f0eee6' }
          },
          axisLabel: {
            color: '#5e5d59',
            fontFamily: 'Georgia, serif',
            formatter: (val) => Math.round(val).toLocaleString('zh-CN')
          }
        },
        series: [
          {
            name: '去年同期',
            type: 'line',
            data: lastYearData,
            symbol: 'circle',
            symbolSize: 6,
            showSymbol: true,
            itemStyle: { color: '#faf9f5', borderColor: '#b0aea5', borderWidth: 2 },
            lineStyle: { color: '#b0aea5', width: 2, type: 'dashed' },
            z: 2
          },
          {
            name: props.yearLabel,
            type: 'line',
            data: currentYearData,
            symbol: 'circle',
            symbolSize: 6,
            showSymbol: true,
            itemStyle: { color: '#c96442', borderColor: '#faf9f5', borderWidth: 2 },
            lineStyle: { color: '#c96442', width: 2.5 },
            areaStyle: showCurrentArea ? {
              color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
                { offset: 0, color: 'rgba(201, 100, 66, 0.15)' },
                { offset: 1, color: 'rgba(201, 100, 66, 0)' }
              ])
            } : null,
            z: 3
          }
        ]
      }

      chartInstance.setOption(option)
    }

    Vue.onMounted(() => {
      if (hasData.value) {
        initChart()
      }
    })

    Vue.onBeforeUnmount(() => {
      if (chartInstance) {
        resizeInstances.delete(chartInstance)
        chartInstance.dispose()
      }
    })

    Vue.watch(() => [props.data, props.yearLabel], () => {
      if (hasData.value) {
        if (!chartInstance) {
          Vue.nextTick(initChart)
        } else {
          Vue.nextTick(updateChart)
        }
      } else if (chartInstance) {
        resizeInstances.delete(chartInstance)
        chartInstance.dispose()
        chartInstance = null
      }
    }, { deep: true })

    return {
      chartRef,
      hasData
    }
  }
}

// Vue Component: MonthlyExpenseChart (ECharts)
const MonthlyExpenseChart = {
  props: ['data'],
  template: `
    <div class="bar-chart">
      <div v-if="data.length === 0" class="chart-empty">暂无数据</div>
      <div v-else class="chart-container">
        <div ref="chartRef" class="chart-canvas"></div>
      </div>
    </div>
  `,
  setup(props) {
    const chartRef = Vue.ref(null)
    let chartInstance = null
    const budget = 8000

    function initChart() {
      if (!chartRef.value) return
      chartInstance = echarts.init(chartRef.value)
      resizeInstances.add(chartInstance)
      updateChart()
    }

    function updateChart() {
      if (!chartInstance) return

      const option = {
        grid: {
          top: 20,
          left: 10,
          right: 15,
          bottom: 0,
          containLabel: true
        },
        tooltip: {
          trigger: 'axis',
          backgroundColor: '#faf9f5',
          borderColor: '#e8e6dc',
          textStyle: { color: '#141413', fontFamily: 'Inter, sans-serif' },
          axisPointer: { type: 'shadow' },
          formatter: (params) => {
            if (!params.length) return ''
            const p = params[0]
            return `${p.name}份支出: ¥${Math.round(p.value).toLocaleString('zh-CN')}`
          }
        },
        xAxis: {
          type: 'category',
          data: props.data.map(d => `${d.month}月`),
          axisLine: { show: false },
          axisTick: { show: false },
          axisLabel: { color: '#5e5d59', margin: 10, fontFamily: 'Inter, sans-serif' }
        },
        yAxis: {
          type: 'value',
          axisLine: { show: false },
          axisTick: { show: false },
          splitLine: {
            lineStyle: { color: '#f0eee6' }
          },
          axisLabel: {
            color: '#5e5d59',
            fontFamily: 'Georgia, serif',
            formatter: (val) => Math.round(val).toLocaleString('zh-CN')
          }
        },
        series: [
          {
            type: 'bar',
            data: props.data.map(d => ({
              value: d.amount,
              itemStyle: {
                // If it exceeds budget, use crimson; if it's high, use terracotta; else warm sand
                color: d.amount >= budget ? '#b53333' : d.amount > budget * 0.5 ? '#c96442' : '#e8e6dc',
                borderRadius: [4, 4, 0, 0]
              }
            })),
            barWidth: '45%',
            markLine: {
              symbol: 'none',
              silent: true,
              lineStyle: { color: '#b53333', type: 'dashed', width: 1.2 },
              label: {
                show: true,
                position: 'end',
                formatter: '预算 ¥8,000',
                color: '#b53333',
                fontSize: 10,
                fontFamily: 'Inter, sans-serif',
                padding: [0, 0, 8, 0]
              },
              data: [{ yAxis: budget }]
            }
          }
        ]
      }

      chartInstance.setOption(option)
    }

    Vue.onMounted(() => {
      if (props.data.length > 0) {
        initChart()
      }
    })

    Vue.onBeforeUnmount(() => {
      if (chartInstance) {
        resizeInstances.delete(chartInstance)
        chartInstance.dispose()
      }
    })

    Vue.watch(() => props.data, () => {
      if (props.data.length > 0) {
        if (!chartInstance) {
          Vue.nextTick(initChart)
        } else {
          Vue.nextTick(updateChart)
        }
      } else if (chartInstance) {
        resizeInstances.delete(chartInstance)
        chartInstance.dispose()
        chartInstance = null
      }
    }, { deep: true })

    return {
      chartRef
    }
  }
}

// Vue Component: BillingDashboard
const BillingDashboard = {
  props: [
    'data', 'years', 'selectedYear', 'loading', 'error'
  ],
  emits: [
    'update:selectedYear'
  ],
  components: {
    DashboardHeader,
    SummaryCard,
    SectionCard,
    RecentTransactions,
    CategoryDonutChart,
    CumulativeExpenseChart,
    MonthlyExpenseChart,
    Icon: IconComponent
  },
  template: `
    <main class="billing-dashboard">
      <DashboardHeader
        :selected-year="selectedYear"
        :years="years"
        :year-label="yearLabel"
        @update:selected-year="$emit('update:selectedYear', $event)"
      />

      <div v-if="error" class="status-banner">{{ error }}</div>
      <div v-else-if="loading" class="status-banner">正在读取账单数据...</div>

      <section class="summary-grid" aria-label="账单摘要">
        <SummaryCard
          v-for="card in summaryCards"
          :key="card.label"
          :label="card.label"
          :value="card.value"
          :hint="card.hint"
          :icon="card.icon"
          :highlight="card.highlight"
        />
      </section>

      <section class="content-grid" aria-label="账单图表">
        <SectionCard class="line-card" :title="cumulativeTitle" description="按交易时间滚动累计，对比去年同期">
          <CumulativeExpenseChart :data="data ? data.cumulativeMonths : []" :year-label="yearLabel" />
        </SectionCard>

        <SectionCard class="donut-card" title="合计支出分类" description="金额占比">
          <CategoryDonutChart :data="data ? data.categories : []" :total="data ? data.summary.totalExpense : 0" />
        </SectionCard>

        <SectionCard class="month-card" title="每月支出" description="红线为 ¥8,000 预算阈值">
          <MonthlyExpenseChart :data="data ? data.months : []" />
        </SectionCard>

        <SectionCard class="table-card" title="最近交易" description="按时间倒序 (最多显示 5 笔)">
          <RecentTransactions :transactions="data ? data.recent : []" />
        </SectionCard>
      </section>
    </main>
  `,
  computed: {
    yearLabel() {
      return formatSelectedYearLabel(this.selectedYear)
    },
    cumulativeTitle() {
      return `${this.yearLabel}累计支出`
    },
    summaryCards() {
      const data = this.data
      const topCategory = data?.summary.topCategory
      return [
        {
          label: '累计支出',
          value: formatCurrency(data?.summary.totalExpense ?? 0),
          hint: data ? `${this.yearLabel}已统计 ${data.months.length} 个月` : '等待数据加载',
          icon: 'WalletCards',
          highlight: true,
        },
        {
          label: '月均支出',
          value: formatCurrency(data?.summary.averageMonthlyExpense ?? 0),
          hint: data?.summary.peakMonth ? `峰值出现在 ${data.summary.peakMonth.label}` : '暂无峰值月份',
          icon: 'ChartNoAxesCombined',
        },
        {
          label: '最大分类',
          value: topCategory ? `${topCategory.type} ${formatPercent(topCategory.percent)}` : '--',
          hint: topCategory ? `${formatCurrency(topCategory.amount)} / ${topCategory.count} 笔` : '暂无分类',
          icon: 'ChartPie',
        },
        {
          label: '交易笔数',
          value: (data?.summary.transactionCount ?? 0).toLocaleString('zh-CN'),
          hint: data ? `${this.yearLabel}共 ${data.transactions.length} 笔` : '等待数据加载',
          icon: 'ReceiptText',
        },
      ]
    }
  }
}

// Vue App Instance Setup
const App = {
  components: { BillingDashboard },
  setup() {
    const files = Vue.ref([])
    const years = Vue.ref([])
    const selectedYear = Vue.ref()
    const transactionsByYear = Vue.ref(new Map())
    const loading = Vue.ref(false)
    const error = Vue.ref('')

    // Compute year transactions
    const filteredTransactions = Vue.computed(() => {
      if (!selectedYear.value) return []
      return transactionsByYear.value.get(selectedYear.value) ?? []
    })

    const dashboardData = Vue.computed(() => {
      if (!selectedYear.value) return undefined
      const transactions = filteredTransactions.value
      const previousYearTransactions = transactionsByYear.value.get(selectedYear.value - 1) ?? []
      return buildDashboardData(transactions, selectedYear.value, previousYearTransactions)
    })

    async function initialize() {
      loading.value = true
      error.value = ''
      try {
        const index = fetchBillIndex()
        files.value = parseIndexedFiles(index)
        years.value = getAvailableYears(files.value)
        selectedYear.value = getDefaultYear(years.value)
        if (selectedYear.value) {
          await loadYearAndComparison(selectedYear.value)
        }
      } catch (err) {
        error.value = err instanceof Error ? err.message : '账单数据读取失败'
      } finally {
        loading.value = false
      }
    }

    async function loadYear(year) {
      if (transactionsByYear.value.has(year)) return
      const transactions = loadTransactionsForYear(files.value, year)
      transactionsByYear.value = new Map(transactionsByYear.value).set(year, transactions)
    }

    async function loadYearAndComparison(year) {
      await loadYear(year)
      if (files.value.some((file) => file.year === year - 1)) {
        await loadYear(year - 1)
      }
    }

    Vue.watch(selectedYear, async (year) => {
      if (!year || files.value.length === 0) return
      loading.value = true
      error.value = ''
      try {
        await loadYearAndComparison(year)
      } catch (err) {
        error.value = err instanceof Error ? err.message : '账单数据读取失败'
      } finally {
        loading.value = false
      }
    })

    Vue.onMounted(initialize)

    return {
      files,
      years,
      selectedYear,
      loading,
      error,
      dashboardData
    }
  },
  template: `
    <BillingDashboard
      v-model:selected-year="selectedYear"
      :years="years"
      :data="dashboardData"
      :loading="loading"
      :error="error"
    />
  `
}

// Initialise and Mount Vue
Vue.createApp(App).mount('#app')
