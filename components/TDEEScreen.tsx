import { convertWeight } from '../utils/logUnits'
import React, { useEffect, useState, useMemo, useCallback } from 'react'
import {
  View,
  Text,
  ScrollView,
  Dimensions,
  TouchableOpacity,
  TextInput,
  Keyboard,
  Alert,
  Platform,
} from 'react-native'
import { styled } from 'nativewind'
import {
  Zap,
  Target,
  TrendingUp,
  Scale,
  Settings2,
  Calculator,
  ChevronDown,
  ChevronUp,
  ChevronLeft,
  ChevronRight,
  Info,
  Activity,
  Pencil,
} from 'lucide-react-native'
import { LineChart } from 'react-native-chart-kit'
import { Picker } from '@react-native-picker/picker'

import type { User as FirebaseUser } from 'firebase/auth'
import type { TDEEConfig, WeightLog, CalorieLog } from '../declarations'
import {
  calculationWeeks,
  DEFAULT_SMOOTHING_WEEKS,
  TDEE_WINDOW_OPTIONS,
} from '../modules/tdeeCalculator'
import { useTDEE } from '../hooks/useTDEE'
import { DataHook } from '../hooks/useData'
import { globalStyles } from '../utils/globalStyles'

const StyledView = styled(View)
const StyledText = styled(Text)
const StyledScrollView = styled(ScrollView)
const StyledTouchableOpacity = styled(TouchableOpacity)
const StyledTextInput = styled(TextInput)

export interface HealthLogGroup {
  dateStr: string
  date: Date
  weightLog?: WeightLog
  calorieLog?: CalorieLog
}

interface TDEEScreenProps {
  user: FirebaseUser | null
  dataHook: DataHook
  onLogPress?: () => void
  onEditLogPress?: (group: HealthLogGroup) => void
}

const screenWidth = Dimensions.get('window').width - 32

const tdeeChartConfig = {
  backgroundGradientFrom: '#18181b',
  backgroundGradientTo: '#18181b',
  backgroundGradientFromOpacity: 0,
  backgroundGradientToOpacity: 0,
  decimalPlaces: 0,
  color: (opacity = 1) => `rgba(16, 185, 129, ${opacity})`,
  labelColor: (opacity = 1) => `rgba(161, 161, 170, ${opacity})`,
  style: {
    borderRadius: 16,
  },
  propsForDots: {
    r: '4',
    strokeWidth: '2',
    stroke: '#10b981',
  },
}

const WEEKS_PER_PAGE = 20
const DAYS_PER_PAGE = 15

const formatWeekDate = (date: Date): string =>
  date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })

const formatWeekRange = (start: Date, end: Date): string =>
  `${formatWeekDate(start)} – ${formatWeekDate(end)}`

interface HistoryPagerProps {
  testIDPrefix: string
  page: number
  pageCount: number
  pageSize: number
  shownCount: number
  total: number
  noun: string
  onPageChange: (page: number) => void
}

/** Newer/Older pager shared by the daily and weekly history tabs. */
const HistoryPager: React.FC<HistoryPagerProps> = ({
  testIDPrefix,
  page,
  pageCount,
  pageSize,
  shownCount,
  total,
  noun,
  onPageChange,
}) => {
  if (pageCount <= 1) return null
  const isNewest = page === 0
  const isOldest = page >= pageCount - 1
  return (
    <StyledView className="flex-row items-center justify-between pt-3 mt-1 border-t border-zinc-800">
      <StyledTouchableOpacity
        testID={`${testIDPrefix}-newer-button`}
        onPress={() => onPageChange(Math.max(0, page - 1))}
        disabled={isNewest}
        activeOpacity={0.7}
        className={`flex-row items-center py-1.5 pr-2 ${
          isNewest ? 'opacity-30' : ''
        }`}>
        <ChevronLeft color="#a1a1aa" size={14} />
        <StyledText className="text-zinc-400 text-[10px] font-black uppercase tracking-wider ml-1">
          Newer
        </StyledText>
      </StyledTouchableOpacity>
      <StyledText className="text-zinc-500 text-[10px] font-bold">
        {`${page * pageSize + 1}–${page * pageSize + shownCount} of ${total} ${noun}`}
      </StyledText>
      <StyledTouchableOpacity
        testID={`${testIDPrefix}-older-button`}
        onPress={() => onPageChange(Math.min(pageCount - 1, page + 1))}
        disabled={isOldest}
        activeOpacity={0.7}
        className={`flex-row items-center py-1.5 pl-2 ${
          isOldest ? 'opacity-30' : ''
        }`}>
        <StyledText className="text-zinc-400 text-[10px] font-black uppercase tracking-wider mr-1">
          Older
        </StyledText>
        <ChevronRight color="#a1a1aa" size={14} />
      </StyledTouchableOpacity>
    </StyledView>
  )
}

function CalculationWindow({
  value,
  onChange,
}: {
  value: number
  onChange: (weeks: number) => void
}) {
  const options = TDEE_WINDOW_OPTIONS.includes(value)
    ? TDEE_WINDOW_OPTIONS
    : [...TDEE_WINDOW_OPTIONS, value].sort((a, b) => a - b)
  return (
    <StyledView className="my-3">
      <StyledText className="text-zinc-400 text-xs font-bold mb-2">
        Calculation window · {value} weeks
      </StyledText>
      <StyledView className="flex-row rounded-xl bg-zinc-950 p-1">
        {options.map((weeks) => (
          <StyledTouchableOpacity
            key={weeks}
            testID={`tdee-window-${weeks}`}
            accessibilityRole="radio"
            accessibilityState={{ checked: weeks === value }}
            accessibilityLabel={`${weeks} weeks`}
            onPress={() => {
              if (weeks !== value) onChange(weeks)
            }}
            className={`flex-1 items-center rounded-lg py-3 ${weeks === value ? 'bg-emerald-700' : ''}`}>
            <StyledText
              className={`font-bold text-sm ${weeks === value ? 'text-white' : 'text-zinc-400'}`}>
              {weeks}
            </StyledText>
          </StyledTouchableOpacity>
        ))}
      </StyledView>
    </StyledView>
  )
}

const TDEEScreen: React.FC<TDEEScreenProps> = ({
  user,
  dataHook,
  onLogPress,
  onEditLogPress,
}) => {
  const {
    weightLogs,
    calorieLogs,
    tdeeConfig,
    saveTDEEConfig,
    loadTDEEConfig,
  } = dataHook

  // Compute TDEE from logs + config
  const tdeeData = useTDEE(weightLogs, calorieLogs, tdeeConfig)

  // Load config on mount
  useEffect(() => {
    loadTDEEConfig(user)
  }, [loadTDEEConfig, user])

  // ── Setup state ──
  const [setupWeightUnit, setSetupWeightUnit] = useState<'kg' | 'lb'>('kg')
  const [setupEnergyUnit, setSetupEnergyUnit] = useState<'cal' | 'kj'>('cal')

  const [setupWeeks, setSetupWeeks] = useState(DEFAULT_SMOOTHING_WEEKS)
  const selectedWeeks = calculationWeeks(tdeeConfig?.smoothingWindowWeeks)
  const windowDays = selectedWeeks * 7
  const coveragePercent = Math.round((100 * tdeeData.loggedDays) / windowDays)

  // ── Unit settings state ──
  const [unitExpanded, setUnitExpanded] = useState(false)
  const [goalWeightInput, setGoalWeightInput] = useState('')
  const [goalRateInput, setGoalRateInput] = useState('')

  // ── Tab state for interactive components ──
  const [activeChartTab, setActiveChartTab] = useState<
    'tdee' | 'weight' | 'calories'
  >('tdee')
  const [activeHistoryTab, setActiveHistoryTab] = useState<'weekly' | 'daily'>(
    'daily',
  )
  const [timeframeDaily, setTimeframeDaily] = useState<number>(7) // default to 7 days
  const [timeframeWeekly, setTimeframeWeekly] = useState<number>(84) // default to 12 weeks = 84 days
  const [weeklyPage, setWeeklyPage] = useState(0) // 0 = most recent weeks
  const [dailyPage, setDailyPage] = useState(0) // 0 = most recent days

  // ── Date Formatting Helpers ──
  const formatChartDate = useCallback((date: Date): string => {
    return date.toLocaleDateString(undefined, {
      month: 'numeric',
      day: 'numeric',
    })
  }, [])

  const getSpacedLabels = useCallback(
    (dates: Date[]): string[] => {
      if (dates.length === 0) return []
      const formatted = dates.map((d) => formatChartDate(d))
      if (formatted.length <= 6) return formatted

      const step = Math.ceil(formatted.length / 5)
      return formatted.map((lbl, idx) => {
        if (idx === 0 || idx === formatted.length - 1 || idx % step === 0) {
          return lbl
        }
        return ''
      })
    },
    [formatChartDate],
  )

  const getSpacedWeekLabels = useCallback((dates: Date[]): string[] => {
    if (dates.length === 0) return []
    const formatted = dates.map((d) => formatWeekDate(d))
    if (formatted.length <= 6) return formatted

    const step = Math.ceil(formatted.length / 5)
    return formatted.map((lbl, idx) => {
      if (idx === 0 || idx === formatted.length - 1 || idx % step === 0) {
        return lbl
      }
      return ''
    })
  }, [])

  // ── Memos for charts & history ──
  const healthLogsByDate = useMemo(() => {
    const map = new Map<string, HealthLogGroup>()
    const getDateStr = (d: Date) => d.toLocaleDateString()

    weightLogs.forEach((log) => {
      const d = log.date.toDate()
      const str = getDateStr(d)
      if (!map.has(str)) map.set(str, { dateStr: str, date: d })
      map.get(str)!.weightLog = log
    })

    calorieLogs.forEach((log) => {
      const d = log.date.toDate()
      const str = getDateStr(d)
      if (!map.has(str)) map.set(str, { dateStr: str, date: d })
      map.get(str)!.calorieLog = log
    })

    return Array.from(map.values()).sort(
      (a, b) => b.date.getTime() - a.date.getTime(),
    )
  }, [weightLogs, calorieLogs])

  const weightChartData = useMemo(() => {
    let filtered = [...weightLogs]
    if (timeframeDaily > 0) {
      const cutoff = new Date()
      cutoff.setDate(cutoff.getDate() - timeframeDaily)
      filtered = filtered.filter((log) => log.date.toDate() >= cutoff)
    }
    const reversed = filtered.reverse()
    const labels = getSpacedLabels(reversed.map((log) => log.date.toDate()))
    return {
      labels,
      datasets: [
        {
          data: reversed.map((log) => log.weight),
        },
      ],
    }
  }, [weightLogs, getSpacedLabels, timeframeDaily])

  const calorieChartData = useMemo(() => {
    let filtered = [...calorieLogs]
    if (timeframeDaily > 0) {
      const cutoff = new Date()
      cutoff.setDate(cutoff.getDate() - timeframeDaily)
      filtered = filtered.filter((log) => log.date.toDate() >= cutoff)
    }
    const reversed = filtered.reverse()
    const labels = getSpacedLabels(reversed.map((log) => log.date.toDate()))
    return {
      labels,
      datasets: [
        {
          data: reversed.map((log) => log.calories),
        },
      ],
    }
  }, [calorieLogs, getSpacedLabels, timeframeDaily])

  // Sync goal inputs when config loads
  useEffect(() => {
    if (tdeeConfig) {
      setGoalWeightInput(tdeeConfig.goalWeight?.toString() ?? '')
      setGoalRateInput(tdeeConfig.goalWeeklyRate?.toString() ?? '')
      setSetupWeightUnit(tdeeConfig.weightUnit ?? 'kg')
      setSetupEnergyUnit(tdeeConfig.energyUnit ?? 'cal')
    }
  }, [
    tdeeConfig?.goalWeight,
    tdeeConfig?.goalWeeklyRate,
    tdeeConfig?.weightUnit,
    tdeeConfig?.energyUnit,
  ])

  // ── Handlers ──

  const handleStartTracking = useCallback(async () => {
    const config: TDEEConfig = {
      weightUnit: setupWeightUnit,
      energyUnit: setupEnergyUnit,
      smoothingWindowWeeks: setupWeeks,
    }

    await saveTDEEConfig(config, user)
  }, [setupWeightUnit, setupEnergyUnit, setupWeeks, saveTDEEConfig, user])

  const handleSaveGoals = useCallback(async () => {
    if (!tdeeConfig) return

    let gw: number | undefined
    let rate: number | undefined

    if (goalWeightInput.trim()) {
      gw = parseFloat(goalWeightInput)
      if (isNaN(gw) || gw <= 0) {
        Alert.alert('Invalid Goal Weight', 'Please enter a valid goal weight.')
        return
      }
    }

    if (goalRateInput.trim()) {
      rate = parseFloat(goalRateInput)
      if (isNaN(rate) || rate <= 0) {
        Alert.alert('Invalid Rate', 'Please enter a valid weekly rate.')
        return
      }
    }

    const updatedConfig: TDEEConfig = {
      ...tdeeConfig,
      weightUnit: setupWeightUnit,
      energyUnit: setupEnergyUnit,
    }

    if (setupWeightUnit !== tdeeConfig.weightUnit) {
      updatedConfig.legacyWeightUnit =
        tdeeConfig.legacyWeightUnit ?? tdeeConfig.weightUnit
    }
    if (setupEnergyUnit !== tdeeConfig.energyUnit) {
      updatedConfig.legacyEnergyUnit =
        tdeeConfig.legacyEnergyUnit ?? tdeeConfig.energyUnit
    }
    const goalValue = (value?: number) =>
      value === undefined
        ? null
        : convertWeight(value, tdeeConfig.weightUnit, setupWeightUnit)
    updatedConfig.goalWeight = goalValue(gw)

    updatedConfig.goalWeeklyRate = goalValue(rate)

    await saveTDEEConfig(updatedConfig, user)
    Alert.alert('Saved', 'Settings updated successfully.')
  }, [
    tdeeConfig,
    goalWeightInput,
    goalRateInput,
    setupWeightUnit,
    setupEnergyUnit,
    saveTDEEConfig,
    user,
  ])

  // ── Chart data ──

  const tdeeChartData = useMemo(() => {
    const weeksWithTDEE = tdeeData.weeks.filter((w) => w.displayTDEE !== null)
    if (weeksWithTDEE.length === 0) {
      return { labels: [''], datasets: [{ data: [0] }] }
    }

    let filtered = [...weeksWithTDEE]
    if (timeframeWeekly > 0) {
      const cutoff = new Date()
      cutoff.setDate(cutoff.getDate() - timeframeWeekly)
      filtered = filtered.filter((w) => w.weekStart >= cutoff)
    }

    const labels = getSpacedWeekLabels(filtered.map((w) => w.weekStart))
    return {
      labels,
      datasets: [
        {
          data: filtered.map((w) => w.displayTDEE!),
          color: (opacity = 1) => `rgba(16, 185, 129, ${opacity})`,
          strokeWidth: 2.5,
        },
      ],
    }
  }, [tdeeData.weeks, timeframeWeekly, getSpacedWeekLabels])

  // ── Weekly breakdown ──

  const allWeeklyBreakdown = useMemo(() => {
    return [...tdeeData.archivedWeeks, ...tdeeData.weeks]
      .filter((w) => w.avgWeight !== null || w.avgCalories !== null)
      .reverse()
  }, [tdeeData.archivedWeeks, tdeeData.weeks])

  const weeklyPageCount = Math.max(
    1,
    Math.ceil(allWeeklyBreakdown.length / WEEKS_PER_PAGE),
  )
  // Clamp rather than reset so deleting logs can't strand the view on an
  // empty page past the end.
  const currentWeeklyPage = Math.min(weeklyPage, weeklyPageCount - 1)

  const weeklyBreakdown = useMemo(
    () =>
      allWeeklyBreakdown.slice(
        currentWeeklyPage * WEEKS_PER_PAGE,
        (currentWeeklyPage + 1) * WEEKS_PER_PAGE,
      ),
    [allWeeklyBreakdown, currentWeeklyPage],
  )

  const dailyPageCount = Math.max(
    1,
    Math.ceil(healthLogsByDate.length / DAYS_PER_PAGE),
  )
  const currentDailyPage = Math.min(dailyPage, dailyPageCount - 1)

  const dailyLogsPage = useMemo(
    () =>
      healthLogsByDate.slice(
        currentDailyPage * DAYS_PER_PAGE,
        (currentDailyPage + 1) * DAYS_PER_PAGE,
      ),
    [healthLogsByDate, currentDailyPage],
  )

  // ── Derived display values ──

  const weightUnit = tdeeConfig?.weightUnit ?? 'kg'
  const energyUnit = tdeeConfig?.energyUnit ?? 'cal'
  const energyLabel = energyUnit === 'cal' ? 'Cal' : 'kJ'
  const isConfigured = tdeeConfig !== null

  const isDeficit =
    tdeeConfig?.goalWeight != null &&
    tdeeData.currentWeight !== null &&
    tdeeConfig.goalWeight < tdeeData.currentWeight

  const isSurplus =
    tdeeConfig?.goalWeight != null &&
    tdeeData.currentWeight !== null &&
    tdeeConfig.goalWeight > tdeeData.currentWeight

  // ── Render ──

  return (
    <StyledScrollView
      className="flex-1 bg-zinc-950"
      showsVerticalScrollIndicator={false}
      contentContainerStyle={{
        paddingBottom: 80,
        paddingHorizontal: 16,
        paddingTop: 8,
      }}
      keyboardShouldPersistTaps="handled">
      {/* ─── Setup Card ─── */}
      {!isConfigured && (
        <StyledView className="bg-zinc-900 border border-zinc-800 rounded-2xl p-4 mb-4 shadow-xl">
          <StyledView className="flex-row items-center mb-3">
            <Settings2 color="#10b981" size={18} />
            <StyledText className="text-sm font-black text-zinc-400 ml-2 tracking-wider uppercase">
              Setup TDEE Tracker
            </StyledText>
          </StyledView>

          <StyledText className="text-zinc-500 text-xs font-bold mb-4">
            Select your preferred units to get started. Your TDEE will be
            calculated adaptively from your daily weight and calorie logs.
          </StyledText>

          <StyledText className="text-zinc-400 text-xs font-bold mb-1.5 uppercase tracking-wide">
            Weight Unit
          </StyledText>
          <StyledView className="bg-zinc-950 border border-zinc-800 rounded-xl mb-4 overflow-hidden">
            <Picker
              testID="weight-unit-picker"
              selectedValue={setupWeightUnit}
              onValueChange={setSetupWeightUnit}
              style={globalStyles.picker}
              itemStyle={globalStyles.pickerItem}
              dropdownIconColor="white">
              <Picker.Item label="Kilograms (kg)" value="kg" />
              <Picker.Item label="Pounds (lb)" value="lb" />
            </Picker>
          </StyledView>

          <StyledText className="text-zinc-400 text-xs font-bold mb-1.5 uppercase tracking-wide">
            Energy Unit
          </StyledText>
          <StyledView className="bg-zinc-950 border border-zinc-800 rounded-xl mb-4 overflow-hidden">
            <Picker
              testID="energy-unit-picker"
              selectedValue={setupEnergyUnit}
              onValueChange={setSetupEnergyUnit}
              style={globalStyles.picker}
              itemStyle={globalStyles.pickerItem}
              dropdownIconColor="white">
              <Picker.Item label="Calories (cal)" value="cal" />
              <Picker.Item label="Kilojoules (kJ)" value="kj" />
            </Picker>
          </StyledView>

          <CalculationWindow value={setupWeeks} onChange={setSetupWeeks} />
          <StyledTouchableOpacity
            onPress={handleStartTracking}
            activeOpacity={0.85}
            className="bg-emerald-600 py-3 rounded-xl items-center shadow-lg">
            <StyledText className="text-white text-sm font-black uppercase tracking-wider">
              Start Tracking
            </StyledText>
          </StyledTouchableOpacity>
        </StyledView>
      )}

      {/* ─── TDEE Dashboard Card ─── */}
      {isConfigured && (
        <StyledView className="bg-zinc-900 border border-zinc-800 rounded-2xl p-4 mb-4 shadow-xl">
          <StyledView className="flex-row items-center mb-3">
            <Zap color="#10b981" size={18} fill="#10b981" />
            <StyledText className="text-sm font-black text-zinc-400 ml-2 tracking-wider uppercase">
              Your TDEE
            </StyledText>
          </StyledView>

          {/* Big TDEE number */}
          <StyledView className="items-center py-2">
            <StyledText className="text-emerald-400 text-5xl font-black">
              {tdeeData.displayTDEE !== null
                ? tdeeData.displayTDEE.toLocaleString()
                : '—'}
            </StyledText>
            <StyledText className="text-zinc-500 text-[10px] font-bold uppercase tracking-wider mt-1">
              {energyLabel}/Day
            </StyledText>
          </StyledView>

          <CalculationWindow
            value={selectedWeeks}
            onChange={(weeks) => {
              if (tdeeConfig)
                void saveTDEEConfig(
                  { ...tdeeConfig, smoothingWindowWeeks: weeks },
                  user,
                )
            }}
          />
          <StyledView className="mb-1">
            <StyledView className="flex-row justify-between items-center mb-2">
              <StyledText className="text-xs text-zinc-400">Period</StyledText>
              <StyledText className="text-xs font-bold text-zinc-100">
                {formatWeekRange(tdeeData.windowStart, tdeeData.windowEnd)}
              </StyledText>
            </StyledView>
            <StyledView className="flex-row justify-between items-center mb-2">
              <StyledText className="text-xs text-zinc-400">
                Logged days
              </StyledText>
              <StyledText className="text-xs font-bold text-zinc-100">
                {tdeeData.loggedDays} / {windowDays}
              </StyledText>
            </StyledView>
            <StyledView className="flex-row justify-between items-center mb-2">
              <StyledText className="text-xs text-zinc-400">
                Data coverage
              </StyledText>
              <StyledText className="text-xs font-bold text-emerald-400">
                {coveragePercent}%
              </StyledText>
            </StyledView>
            <StyledText className="text-xs text-zinc-400 leading-4">
              Coverage counts days with both weight and calories logged.
            </StyledText>
          </StyledView>

          {/* Mini stats row */}
          <StyledView className="flex-row justify-between items-center pt-3 mt-2 border-t border-zinc-800/80">
            <StyledView className="items-center flex-1">
              <StyledText className="text-white text-lg font-black">
                {tdeeData.currentWeight !== null
                  ? `${tdeeData.currentWeight.toFixed(1)}`
                  : '—'}
              </StyledText>
              <StyledText className="text-zinc-500 text-[10px] font-bold uppercase tracking-wider mt-1">
                Current ({weightUnit})
              </StyledText>
            </StyledView>

            <StyledView className="items-center flex-1 border-x border-zinc-800/80">
              <StyledText
                className={`text-lg font-black ${
                  tdeeData.totalWeightChange !== null
                    ? tdeeData.totalWeightChange < 0
                      ? 'text-emerald-400'
                      : tdeeData.totalWeightChange > 0
                        ? 'text-red-400'
                        : 'text-white'
                    : 'text-white'
                }`}>
                {tdeeData.totalWeightChange !== null
                  ? `${tdeeData.totalWeightChange > 0 ? '+' : ''}${tdeeData.totalWeightChange.toFixed(1)}`
                  : '—'}
              </StyledText>
              <StyledText className="text-zinc-500 text-[10px] font-bold uppercase tracking-wider mt-1">
                Δ Weight ({weightUnit})
              </StyledText>
            </StyledView>

            <StyledView className="items-center flex-1 border-l border-zinc-800/80">
              <StyledText className="text-indigo-400 text-lg font-black">
                {tdeeData.weeksWithData}
              </StyledText>
              <StyledText className="text-zinc-500 text-[10px] font-bold uppercase tracking-wider mt-1">
                Weeks
              </StyledText>
            </StyledView>
          </StyledView>

          {/* Log Daily Stats Action Button */}
          <StyledTouchableOpacity
            onPress={onLogPress}
            activeOpacity={0.85}
            className="mt-4 flex-row items-center justify-center bg-emerald-600/10 border border-emerald-500/20 py-3 rounded-xl shadow-sm">
            <Activity color="#10b981" size={16} />
            <StyledText className="text-emerald-400 text-xs font-black uppercase tracking-wider ml-2.5">
              Log Weight / Calories
            </StyledText>
          </StyledTouchableOpacity>

          {/* Not enough data info */}
          {!tdeeData.hasEnoughData && (
            <StyledView className="flex-row items-start mt-3 bg-zinc-950/50 border border-zinc-800/60 rounded-xl p-3">
              <Info color="#a1a1aa" size={14} style={{ marginTop: 1 }} />
              <StyledText className="text-zinc-400 text-[11px] font-bold ml-2 flex-1 leading-4">
                Log weight & calories daily. Need at least 2 weeks of data for
                accurate TDEE.
              </StyledText>
            </StyledView>
          )}
        </StyledView>
      )}

      {/* ─── Goal & Projections Card ─── */}
      {isConfigured && (
        <StyledView className="bg-zinc-900 border border-zinc-800 rounded-2xl p-4 mb-4 shadow-xl">
          <StyledView className="flex-row items-center mb-3">
            <Target color="#fb923c" size={18} />
            <StyledText className="text-sm font-black text-zinc-400 ml-2 tracking-wider uppercase">
              Weight Management Goal
            </StyledText>
          </StyledView>

          {/* Inputs Row */}
          <StyledView className="flex-row gap-3 mb-4">
            <StyledView className="flex-1">
              <StyledText className="text-zinc-500 text-[10px] font-bold uppercase tracking-wider mb-1">
                Goal Weight ({weightUnit})
              </StyledText>
              <StyledTextInput
                testID="goal-weight-input"
                className="bg-zinc-950 border border-zinc-800 text-white p-3 rounded-xl font-bold text-sm"
                // On web 'numeric' becomes inputmode="numeric", a keypad with
                // no decimal key on iOS Safari. Native 'numeric' has one.
                keyboardType={Platform.OS === 'web' ? 'decimal-pad' : 'numeric'}
                value={goalWeightInput}
                onChangeText={setGoalWeightInput}
                placeholder={`e.g. ${weightUnit === 'kg' ? '75' : '165'}`}
                placeholderTextColor="#52525b"
                returnKeyType="done"
                onSubmitEditing={Keyboard.dismiss}
              />
            </StyledView>

            <StyledView className="flex-1">
              <StyledText className="text-zinc-500 text-[10px] font-bold uppercase tracking-wider mb-1">
                Weekly Rate ({weightUnit}/wk)
              </StyledText>
              <StyledTextInput
                testID="goal-rate-input"
                className="bg-zinc-950 border border-zinc-800 text-white p-3 rounded-xl font-bold text-sm"
                keyboardType={Platform.OS === 'web' ? 'decimal-pad' : 'numeric'}
                value={goalRateInput}
                onChangeText={setGoalRateInput}
                placeholder="e.g. 0.5"
                placeholderTextColor="#52525b"
                returnKeyType="done"
                onSubmitEditing={Keyboard.dismiss}
              />
            </StyledView>
          </StyledView>

          <StyledTouchableOpacity
            testID="update-goal-button"
            onPress={handleSaveGoals}
            activeOpacity={0.85}
            className="bg-orange-500 py-3 rounded-xl items-center shadow-lg mb-4">
            <StyledText className="text-white text-sm font-black uppercase tracking-wider">
              Update Goal
            </StyledText>
          </StyledTouchableOpacity>

          {/* Projections Section */}
          {tdeeData.goalCalories !== null ? (
            <StyledView className="bg-zinc-950/50 border border-zinc-800/60 rounded-xl p-3">
              <StyledText className="text-zinc-400 text-xs font-black uppercase tracking-wider mb-3 text-center border-b border-zinc-850 pb-2">
                Calculated Targets & Projections
              </StyledText>

              <StyledView className="space-y-2.5">
                <StyledView className="flex-row justify-between items-center">
                  <StyledText className="text-zinc-500 text-[10px] font-bold uppercase tracking-wider">
                    Goal Calories
                  </StyledText>
                  <StyledText className="text-white font-black text-sm">
                    {Math.round(tdeeData.goalCalories).toLocaleString()}{' '}
                    {energyLabel}/Day
                  </StyledText>
                </StyledView>

                <StyledView className="flex-row justify-between items-center border-t border-zinc-900/60 pt-2.5">
                  <StyledText className="text-zinc-500 text-[10px] font-bold uppercase tracking-wider">
                    Daily Deficit/Surplus
                  </StyledText>
                  <StyledText
                    className={`font-black text-sm ${
                      tdeeData.dailyDeficit !== null &&
                      tdeeData.dailyDeficit < 0
                        ? 'text-emerald-400'
                        : 'text-red-400'
                    }`}>
                    {tdeeData.dailyDeficit !== null
                      ? `${isDeficit ? '-' : isSurplus ? '+' : ''}${Math.abs(Math.round(tdeeData.dailyDeficit)).toLocaleString()} ${energyLabel}`
                      : '—'}
                  </StyledText>
                </StyledView>

                {tdeeData.weeksToGoal !== null && (
                  <StyledView className="flex-row justify-between items-center border-t border-zinc-900/60 pt-2.5">
                    <StyledText className="text-zinc-500 text-[10px] font-bold uppercase tracking-wider">
                      Weeks to Goal
                    </StyledText>
                    <StyledText className="text-white font-black text-sm">
                      {Math.ceil(tdeeData.weeksToGoal)} Weeks
                    </StyledText>
                  </StyledView>
                )}

                {tdeeData.goalDate !== null && (
                  <StyledView className="flex-row justify-between items-center border-t border-zinc-900/60 pt-2.5">
                    <StyledText className="text-zinc-500 text-[10px] font-bold uppercase tracking-wider">
                      Estimated Date
                    </StyledText>
                    <StyledText className="text-white font-black text-sm">
                      {tdeeData.goalDate.toLocaleDateString(undefined, {
                        month: 'short',
                        day: 'numeric',
                        year: 'numeric',
                      })}
                    </StyledText>
                  </StyledView>
                )}
              </StyledView>
            </StyledView>
          ) : (
            <StyledView className="bg-zinc-950/30 border border-dashed border-zinc-800 rounded-xl p-4 items-center">
              <Info color="#52525b" size={20} />
              <StyledText className="text-zinc-500 text-[11px] font-bold text-center mt-2 leading-4">
                Provide a Goal Weight and Weekly Rate to calculate your daily
                calorie target and projections.
              </StyledText>
            </StyledView>
          )}
        </StyledView>
      )}

      {/* ─── Interactive Trends Card ─── */}
      {isConfigured && (
        <StyledView className="bg-zinc-900 border border-zinc-800 rounded-2xl p-4 mb-4 shadow-xl">
          <StyledView className="flex-row items-center justify-between mb-3">
            <StyledView className="flex-row items-center">
              <TrendingUp color="#10b981" size={18} />
              <StyledText className="text-sm font-black text-zinc-400 ml-2 tracking-wider uppercase">
                Progress Trends
              </StyledText>
            </StyledView>
          </StyledView>

          {/* Chart Tab Selector */}
          <StyledView className="flex-row bg-zinc-950 border border-zinc-800/80 p-1 rounded-xl mb-4">
            <StyledTouchableOpacity
              testID="chart-tab-tdee"
              onPress={() => setActiveChartTab('tdee')}
              activeOpacity={0.8}
              className={`flex-1 py-2 rounded-lg items-center ${
                activeChartTab === 'tdee' ? 'bg-zinc-800 shadow-sm' : ''
              }`}>
              <StyledText
                className={`text-[10px] font-black uppercase tracking-wider ${
                  activeChartTab === 'tdee' ? 'text-white' : 'text-zinc-500'
                }`}>
                TDEE
              </StyledText>
            </StyledTouchableOpacity>
            <StyledTouchableOpacity
              testID="chart-tab-weight"
              onPress={() => setActiveChartTab('weight')}
              activeOpacity={0.8}
              className={`flex-1 py-2 rounded-lg items-center ${
                activeChartTab === 'weight' ? 'bg-zinc-800 shadow-sm' : ''
              }`}>
              <StyledText
                className={`text-[10px] font-black uppercase tracking-wider ${
                  activeChartTab === 'weight' ? 'text-white' : 'text-zinc-500'
                }`}>
                Weight
              </StyledText>
            </StyledTouchableOpacity>
            <StyledTouchableOpacity
              testID="chart-tab-calories"
              onPress={() => setActiveChartTab('calories')}
              activeOpacity={0.8}
              className={`flex-1 py-2 rounded-lg items-center ${
                activeChartTab === 'calories' ? 'bg-zinc-800 shadow-sm' : ''
              }`}>
              <StyledText
                className={`text-[10px] font-black uppercase tracking-wider ${
                  activeChartTab === 'calories' ? 'text-white' : 'text-zinc-500'
                }`}>
                Calories
              </StyledText>
            </StyledTouchableOpacity>
          </StyledView>

          {/* Timeframe Selector */}
          <StyledView className="flex-row bg-zinc-950 border border-zinc-800/80 p-1 rounded-xl mb-4">
            {activeChartTab === 'tdee'
              ? (
                  [
                    { label: '4 Weeks', value: 28, testID: 'timeframe-4w' },
                    { label: '12 Weeks', value: 84, testID: 'timeframe-12w' },
                    { label: '6 Months', value: 180, testID: 'timeframe-6m' },
                    { label: 'All', value: 0, testID: 'timeframe-all-weekly' },
                  ] as const
                ).map((item) => (
                  <StyledTouchableOpacity
                    key={item.value}
                    testID={item.testID}
                    onPress={() => setTimeframeWeekly(item.value)}
                    activeOpacity={0.8}
                    className={`flex-1 py-1.5 rounded-lg items-center ${
                      timeframeWeekly === item.value
                        ? 'bg-zinc-800 shadow-sm'
                        : ''
                    }`}>
                    <StyledText
                      className={`text-[9px] font-black uppercase tracking-wider ${
                        timeframeWeekly === item.value
                          ? 'text-white'
                          : 'text-zinc-500'
                      }`}>
                      {item.label}
                    </StyledText>
                  </StyledTouchableOpacity>
                ))
              : (
                  [
                    { label: '7 Days', value: 7, testID: 'timeframe-7d' },
                    { label: '30 Days', value: 30, testID: 'timeframe-30d' },
                    { label: '90 Days', value: 90, testID: 'timeframe-90d' },
                    { label: 'All', value: 0, testID: 'timeframe-all' },
                  ] as const
                ).map((item) => (
                  <StyledTouchableOpacity
                    key={item.value}
                    testID={item.testID}
                    onPress={() => setTimeframeDaily(item.value)}
                    activeOpacity={0.8}
                    className={`flex-1 py-1.5 rounded-lg items-center ${
                      timeframeDaily === item.value
                        ? 'bg-zinc-800 shadow-sm'
                        : ''
                    }`}>
                    <StyledText
                      className={`text-[9px] font-black uppercase tracking-wider ${
                        timeframeDaily === item.value
                          ? 'text-white'
                          : 'text-zinc-500'
                      }`}>
                      {item.label}
                    </StyledText>
                  </StyledTouchableOpacity>
                ))}
          </StyledView>

          {/* Chart Body */}
          {activeChartTab === 'tdee' && (
            <StyledView>
              <StyledText className="text-zinc-500 text-[10px] font-semibold mb-3">
                Smoothed TDEE over time ({energyLabel}/day)
              </StyledText>
              {tdeeChartData.datasets[0].data.length >= 2 ? (
                <LineChart
                  data={tdeeChartData}
                  width={screenWidth - 20}
                  height={170}
                  chartConfig={tdeeChartConfig}
                  bezier
                  style={{
                    borderRadius: 12,
                    marginLeft: -40,
                    marginRight: -30,
                  }}
                />
              ) : (
                <StyledView className="h-[170] justify-center items-center border border-dashed border-zinc-800 rounded-xl py-6">
                  <TrendingUp color="#3f3f46" size={36} />
                  <StyledText className="text-zinc-500 text-xs italic text-center mt-3 px-4">
                    Need at least 2 weeks of calculation data in the selected
                    timeframe to display TDEE trend chart.
                  </StyledText>
                </StyledView>
              )}
            </StyledView>
          )}

          {activeChartTab === 'weight' && (
            <StyledView>
              <StyledText className="text-zinc-500 text-[10px] font-semibold mb-3">
                Body weight over time ({weightUnit})
              </StyledText>
              {weightChartData.datasets[0].data.length >= 2 ? (
                <LineChart
                  data={weightChartData}
                  width={screenWidth - 20}
                  height={170}
                  chartConfig={{
                    backgroundGradientFrom: '#18181b',
                    backgroundGradientTo: '#18181b',
                    backgroundGradientFromOpacity: 0,
                    backgroundGradientToOpacity: 0,
                    decimalPlaces: 1,
                    color: (opacity = 1) => `rgba(99, 102, 241, ${opacity})`,
                    labelColor: (opacity = 1) =>
                      `rgba(161, 161, 170, ${opacity})`,
                    style: {
                      borderRadius: 16,
                    },
                    propsForDots: {
                      r: '4',
                      strokeWidth: '2',
                      stroke: '#6366f1',
                    },
                  }}
                  bezier
                  style={{
                    borderRadius: 12,
                    marginLeft: -40,
                    marginRight: -30,
                  }}
                />
              ) : (
                <StyledView className="h-[170] justify-center items-center border border-dashed border-zinc-800 rounded-xl py-6">
                  <Scale color="#3f3f46" size={36} />
                  <StyledText className="text-zinc-500 text-xs italic text-center mt-3 px-4">
                    Need at least 2 entries in the selected timeframe to display
                    weight progress chart.
                  </StyledText>
                </StyledView>
              )}
            </StyledView>
          )}

          {activeChartTab === 'calories' && (
            <StyledView>
              <StyledText className="text-zinc-500 text-[10px] font-semibold mb-3">
                Daily caloric intake ({energyLabel})
              </StyledText>
              {calorieChartData.datasets[0].data.length >= 2 ? (
                <LineChart
                  data={calorieChartData}
                  width={screenWidth - 20}
                  height={170}
                  chartConfig={{
                    backgroundGradientFrom: '#18181b',
                    backgroundGradientTo: '#18181b',
                    backgroundGradientFromOpacity: 0,
                    backgroundGradientToOpacity: 0,
                    decimalPlaces: 0,
                    color: (opacity = 1) => `rgba(244, 63, 94, ${opacity})`,
                    labelColor: (opacity = 1) =>
                      `rgba(161, 161, 170, ${opacity})`,
                    style: {
                      borderRadius: 16,
                    },
                    propsForDots: {
                      r: '4',
                      strokeWidth: '2',
                      stroke: '#f43f5e',
                    },
                  }}
                  bezier
                  style={{
                    borderRadius: 12,
                    marginLeft: -40,
                    marginRight: -30,
                  }}
                />
              ) : (
                <StyledView className="h-[170] justify-center items-center border border-dashed border-zinc-800 rounded-xl py-6">
                  <Activity color="#3f3f46" size={36} />
                  <StyledText className="text-zinc-500 text-xs italic text-center mt-3 px-4">
                    Need at least 2 entries in the selected timeframe to display
                    calorie progress chart.
                  </StyledText>
                </StyledView>
              )}
            </StyledView>
          )}
        </StyledView>
      )}

      {/* ─── History & Breakdown Card ─── */}
      {isConfigured && (
        <StyledView className="bg-zinc-900 border border-zinc-800 rounded-2xl p-4 mb-4 shadow-xl">
          <StyledView className="flex-row items-center justify-between mb-3">
            <StyledView className="flex-row items-center">
              <Calculator color="#6366f1" size={18} />
              <StyledText className="text-sm font-black text-zinc-400 ml-2 tracking-wider uppercase">
                History & Breakdown
              </StyledText>
            </StyledView>
          </StyledView>

          {/* History Tab Selector */}
          <StyledView className="flex-row bg-zinc-950 border border-zinc-800/80 p-1 rounded-xl mb-4">
            <StyledTouchableOpacity
              testID="daily-logs-tab"
              onPress={() => setActiveHistoryTab('daily')}
              activeOpacity={0.8}
              className={`flex-1 py-2 rounded-lg items-center ${
                activeHistoryTab === 'daily' ? 'bg-zinc-800 shadow-sm' : ''
              }`}>
              <StyledText
                className={`text-[10px] font-black uppercase tracking-wider ${
                  activeHistoryTab === 'daily' ? 'text-white' : 'text-zinc-500'
                }`}>
                Daily Logs
              </StyledText>
            </StyledTouchableOpacity>
            <StyledTouchableOpacity
              testID="weekly-average-tab"
              onPress={() => setActiveHistoryTab('weekly')}
              activeOpacity={0.8}
              className={`flex-1 py-2 rounded-lg items-center ${
                activeHistoryTab === 'weekly' ? 'bg-zinc-800 shadow-sm' : ''
              }`}>
              <StyledText
                className={`text-[10px] font-black uppercase tracking-wider ${
                  activeHistoryTab === 'weekly' ? 'text-white' : 'text-zinc-500'
                }`}>
                Weekly Average
              </StyledText>
            </StyledTouchableOpacity>
          </StyledView>

          {/* Weekly Average Breakdown Tab */}
          {activeHistoryTab === 'weekly' && (
            <StyledView>
              {weeklyBreakdown.length > 0 ? (
                <StyledView>
                  {/* Header row */}
                  <StyledView className="flex-row py-2 border-b border-zinc-800">
                    <StyledText className="flex-[2] text-zinc-500 text-[9px] font-bold uppercase tracking-wider">
                      Week
                    </StyledText>
                    <StyledText className="flex-1 text-zinc-500 text-[9px] font-bold uppercase tracking-wider text-right">
                      Avg Wt
                    </StyledText>
                    <StyledText className="flex-1 text-zinc-500 text-[9px] font-bold uppercase tracking-wider text-right">
                      Avg Cal
                    </StyledText>
                    <StyledText className="flex-1 text-zinc-500 text-[9px] font-bold uppercase tracking-wider text-right">
                      Δ Wt
                    </StyledText>
                    <StyledText className="flex-1 text-zinc-500 text-[9px] font-bold uppercase tracking-wider text-right">
                      TDEE
                    </StyledText>
                  </StyledView>

                  {weeklyBreakdown.map((week, index) => {
                    const weightDeltaColor =
                      week.weightDelta !== null
                        ? week.weightDelta < 0
                          ? 'text-emerald-400'
                          : week.weightDelta > 0
                            ? 'text-red-400'
                            : 'text-zinc-400'
                        : 'text-zinc-600'

                    return (
                      <StyledView
                        key={week.weekStart.toISOString()}
                        className={`flex-row py-2.5 items-center ${
                          index < weeklyBreakdown.length - 1
                            ? 'border-b border-zinc-800/60'
                            : ''
                        }`}>
                        <StyledText className="flex-[2] text-zinc-400 text-[10px] font-bold">
                          {formatWeekRange(week.weekStart, week.weekEnd)}
                        </StyledText>
                        <StyledText className="flex-1 text-white text-xs font-black text-right">
                          {week.avgWeight !== null
                            ? week.avgWeight.toFixed(1)
                            : '—'}
                        </StyledText>
                        <StyledText className="flex-1 text-white text-xs font-black text-right">
                          {week.avgCalories !== null
                            ? Math.round(week.avgCalories).toLocaleString()
                            : '—'}
                        </StyledText>
                        <StyledText
                          className={`flex-1 text-xs font-black text-right ${weightDeltaColor}`}>
                          {week.weightDelta !== null
                            ? `${week.weightDelta > 0 ? '+' : ''}${week.weightDelta.toFixed(1)}`
                            : '—'}
                        </StyledText>
                        <StyledText className="flex-1 text-emerald-400 text-xs font-black text-right">
                          {week.displayTDEE !== null
                            ? week.displayTDEE.toLocaleString()
                            : '—'}
                        </StyledText>
                      </StyledView>
                    )
                  })}

                  <HistoryPager
                    testIDPrefix="weekly"
                    page={currentWeeklyPage}
                    pageCount={weeklyPageCount}
                    pageSize={WEEKS_PER_PAGE}
                    shownCount={weeklyBreakdown.length}
                    total={allWeeklyBreakdown.length}
                    noun="weeks"
                    onPageChange={setWeeklyPage}
                  />
                </StyledView>
              ) : (
                <StyledText className="text-zinc-500 text-xs italic text-center py-6">
                  No weekly average data calculated yet. Log daily entries to
                  populate averages.
                </StyledText>
              )}
            </StyledView>
          )}

          {/* Daily History Tab */}
          {activeHistoryTab === 'daily' && (
            <StyledView>
              {healthLogsByDate.length > 0 ? (
                <StyledView>
                  {dailyLogsPage.map((group, index) => (
                    <StyledTouchableOpacity
                      key={group.dateStr}
                      onPress={() => onEditLogPress?.(group)}
                      activeOpacity={0.7}
                      className={`flex-row justify-between items-center py-3.5 ${
                        index < dailyLogsPage.length - 1
                          ? 'border-b border-zinc-800/60'
                          : ''
                      }`}>
                      <StyledView className="flex-row items-center">
                        <Activity color="#10b981" size={16} />
                        <StyledView className="ml-3">
                          {group.weightLog && (
                            <StyledText className="text-white font-extrabold text-sm">
                              {group.weightLog.weight} {weightUnit}
                            </StyledText>
                          )}
                          {group.calorieLog && (
                            <StyledText className="text-zinc-400 font-bold text-xs">
                              {group.calorieLog.calories} {energyLabel}
                            </StyledText>
                          )}
                        </StyledView>
                      </StyledView>
                      <StyledView className="flex-row items-center">
                        <StyledText className="text-zinc-500 text-[10px] font-bold uppercase tracking-wider mr-3">
                          {group.date.toLocaleDateString(undefined, {
                            weekday: 'short',
                            month: 'short',
                            day: 'numeric',
                            year: 'numeric',
                          })}
                        </StyledText>
                        <Pencil color="#71717a" size={12} />
                      </StyledView>
                    </StyledTouchableOpacity>
                  ))}
                  <HistoryPager
                    testIDPrefix="daily"
                    page={currentDailyPage}
                    pageCount={dailyPageCount}
                    pageSize={DAYS_PER_PAGE}
                    shownCount={dailyLogsPage.length}
                    total={healthLogsByDate.length}
                    noun="days"
                    onPageChange={setDailyPage}
                  />
                </StyledView>
              ) : (
                <StyledText className="text-zinc-500 text-xs italic text-center py-6">
                  No daily stats logged yet. Tap &apos;Log Weight /
                  Calories&apos; to get started!
                </StyledText>
              )}
            </StyledView>
          )}
        </StyledView>
      )}

      {/* ─── Preferences Card (Collapsible) ─── */}
      {isConfigured && (
        <StyledView className="bg-zinc-900 border border-zinc-800 rounded-2xl mb-4 shadow-xl overflow-hidden">
          <StyledTouchableOpacity
            testID="preferences-expand-button"
            onPress={() => setUnitExpanded(!unitExpanded)}
            activeOpacity={0.7}
            className="flex-row items-center justify-between p-4">
            <StyledView className="flex-row items-center">
              <Settings2 color="#a1a1aa" size={18} />
              <StyledText className="text-sm font-black text-zinc-400 ml-2 tracking-wider uppercase">
                Preferences
              </StyledText>
            </StyledView>
            {unitExpanded ? (
              <ChevronUp color="#71717a" size={18} />
            ) : (
              <ChevronDown color="#71717a" size={18} />
            )}
          </StyledTouchableOpacity>

          {unitExpanded && (
            <StyledView className="px-4 pb-4">
              <StyledText className="text-zinc-400 text-xs font-bold mb-1.5 uppercase tracking-wide">
                Weight Unit
              </StyledText>
              <StyledView className="bg-zinc-950 border border-zinc-800 rounded-xl mb-4 overflow-hidden">
                <Picker
                  testID="weight-unit-picker"
                  selectedValue={setupWeightUnit}
                  onValueChange={setSetupWeightUnit}
                  style={globalStyles.picker}
                  itemStyle={globalStyles.pickerItem}
                  dropdownIconColor="white">
                  <Picker.Item label="Kilograms (kg)" value="kg" />
                  <Picker.Item label="Pounds (lb)" value="lb" />
                </Picker>
              </StyledView>

              <StyledText className="text-zinc-400 text-xs font-bold mb-1.5 uppercase tracking-wide">
                Energy Unit
              </StyledText>
              <StyledView className="bg-zinc-950 border border-zinc-800 rounded-xl mb-4 overflow-hidden">
                <Picker
                  testID="energy-unit-picker"
                  selectedValue={setupEnergyUnit}
                  onValueChange={setSetupEnergyUnit}
                  style={globalStyles.picker}
                  itemStyle={globalStyles.pickerItem}
                  dropdownIconColor="white">
                  <Picker.Item label="Calories (cal)" value="cal" />
                  <Picker.Item label="Kilojoules (kj)" value="kj" />
                </Picker>
              </StyledView>

              <StyledTouchableOpacity
                testID="save-preferences-button"
                onPress={handleSaveGoals}
                activeOpacity={0.85}
                className="bg-zinc-800 border border-zinc-700 py-3 rounded-xl items-center shadow-lg">
                <StyledText className="text-white text-sm font-black uppercase tracking-wider">
                  Save Preferences
                </StyledText>
              </StyledTouchableOpacity>
            </StyledView>
          )}
        </StyledView>
      )}
    </StyledScrollView>
  )
}

export default TDEEScreen
