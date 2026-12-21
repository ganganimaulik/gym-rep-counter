import { comparisonGym, emptyEquipment } from '../utils/equipment'
import React, { useEffect, useMemo, useState } from 'react'
import {
  ScrollView,
  Text,
  View,
  TouchableOpacity,
  TextInput,
} from 'react-native'
import { styled } from 'nativewind'
import {
  ChevronLeft,
  ChevronRight,
  Trophy,
  CheckCircle2,
} from 'lucide-react-native'
import type { User } from 'firebase/auth'
import type { DataHook, Workout } from '../hooks/useData'
import type { WorkoutSet } from '../declarations'
import { useTDEE } from '../hooks/useTDEE'
import {
  dayLabel,
  numberLabel,
  movement,
  workoutReport,
  weekReport,
  reportHistory,
  trainingTotals,
  loadHighs,
} from '../utils/fitnessReports'
import { formatLoad, formatSetSummary } from '../utils/lastSession'
import { toLocalYMD } from '../utils/analyticsUtils'
import { copyLogsToClipboard } from '../utils/exportUtils'

const Box = styled(View)
const Label = styled(Text)
const Button = styled(TouchableOpacity)
const Scroll = styled(ScrollView)
const Input = styled(TextInput)
type Props = { data: DataHook; user: User | null; today: string }
type Totals = ReturnType<typeof trainingTotals>

// Only request history while a report is visible. Never wait on the network
// to show today's saved sets, including any that are queued offline.
function useReport({ data, user, today }: Props) {
  const [past, setPast] = useState<WorkoutSet[]>()
  const [failed, setFailed] = useState(false)
  const [attempt, retry] = useState(0)
  const { fetchFullHistory, todaysCompletions } = data
  useEffect(() => {
    let live = true
    setFailed(false)
    fetchFullHistory(user, 89, true)
      .then((rows) => {
        if (live) setPast(rows)
      })
      .catch(() => {
        if (live) setFailed(true)
      })
    return () => {
      live = false
    }
  }, [fetchFullHistory, user, today, attempt])
  const history = useMemo(
    () =>
      reportHistory(past ?? [], todaysCompletions, today).map((s) => ({
        ...s,
        gym: comparisonGym(data.settings?.equipment ?? emptyEquipment, s),
      })),
    [past, todaysCompletions, today, data.settings?.equipment],
  )
  const status = failed ? (
    <Button accessibilityRole="button" onPress={() => retry((v) => v + 1)}>
      <Label className="text-amber-400 text-sm">
        History unavailable. Tap to retry.
      </Label>
    </Button>
  ) : !past ? (
    <Label className="text-zinc-400 text-sm">Loading workout history…</Label>
  ) : null
  return { history, status }
}

function Training({
  totals,
  previous,
  comparison,
  weekly = false,
}: {
  weekly?: boolean
  totals: Totals
  previous?: Totals | null
  comparison: string
}) {
  const metrics: [string, keyof Totals][] = [
    ['Workouts', 'workouts'],
    ['Sets', 'sets'],
    ['Reps', 'reps'],
  ]
  if (!weekly) metrics[0] = ['Exercises', 'exercises']
  if (totals.kg || previous?.kg) metrics.push(['Volume · kg', 'kg'])
  if (totals.plates || previous?.plates)
    metrics.push(['Volume · plates', 'plates'])
  return (
    <Box className="gap-3">
      {previous && (
        <Box className="flex-row items-center">
          <Label className="text-zinc-400 text-xs flex-1">Metric</Label>
          <Label className="text-zinc-400 text-xs">Total</Label>
          <Label className="text-zinc-400 text-xs w-24 text-right">
            Change
          </Label>
        </Box>
      )}
      {metrics.map(([name, key]) => {
        const diff = totals[key] - (previous?.[key] ?? 0)
        return (
          <Box key={key} className="flex-row items-center">
            <Label className="text-zinc-300 text-sm flex-1">{name}</Label>
            <Label className="text-white font-bold text-base">
              {numberLabel(totals[key])}
            </Label>
            {previous && (
              <Label
                className={`w-24 text-right font-bold text-sm ${diff > 0 ? 'text-emerald-400' : 'text-zinc-400'}`}>
                {diff > 0 ? '+' : ''}
                {numberLabel(diff)}
              </Label>
            )}
          </Box>
        )
      })}
      {previous && (
        <Label className="text-zinc-400 text-xs">{comparison}</Label>
      )}
    </Box>
  )
}

function Highs({ highs }: { highs: ReturnType<typeof loadHighs> }) {
  if (!highs.length) return null
  return (
    <Box className="rounded-xl p-3 bg-indigo-950 gap-2">
      <Box className="flex-row items-center gap-2">
        <Trophy size={16} color="#a5b4fc" />
        <Label className="text-white font-bold">
          New weight highs · {highs.length}
        </Label>
      </Box>
      {highs.map(({ key, set, previous }) => (
        <Box className="flex-row gap-2" key={key}>
          <Label className="text-indigo-200 flex-1 text-sm">
            {movement(set)}
          </Label>
          <Label className="text-white font-bold text-sm">
            {previous} → {formatLoad(set)}
          </Label>
        </Box>
      ))}
      <Label className="text-indigo-200 text-xs">
        Compared with earlier logs in the last 90 days.
      </Label>
    </Box>
  )
}

function ExerciseList({ sets }: { sets: WorkoutSet[] }) {
  const groups = new Map<string, WorkoutSet[]>()
  for (const s of sets) {
    const key = JSON.stringify([
      s.exerciseId,
      s.variant ?? '',
      s.gym ?? '',
      s.machine ?? '',
    ])
    const rows = groups.get(key) ?? []
    rows.push(s)
    groups.set(key, rows)
  }
  return (
    <Box className="gap-3">
      {[...groups].map(([key, rows]) => (
        <Box key={key} className="gap-1">
          <Label className="text-white font-semibold text-sm">
            {movement(rows[0])}
          </Label>
          <Label className="text-zinc-400 text-sm">
            {rows.map(formatSetSummary).join('   ·   ')}
          </Label>
        </Box>
      ))}
    </Box>
  )
}

function Reflection({
  data,
  user,
  name,
}: Pick<Props, 'data' | 'user'> & { name: string }) {
  const [open, setOpen] = useState(false)
  const [rating, setRating] = useState(0)
  const [note, setNote] = useState('')
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'error'>(
    'idle',
  )
  if (state === 'saved')
    return (
      <Label className="text-emerald-400 font-semibold">Saved to Journal</Label>
    )
  if (!open)
    return (
      <Button
        accessibilityRole="button"
        onPress={() => setOpen(true)}
        className="py-2">
        <Label className="text-indigo-300 font-bold">
          Add a rating or note
        </Label>
      </Button>
    )
  const save = async () => {
    if (state === 'saving' || (!rating && !note.trim())) return
    setState('saving')
    try {
      await data.addJournalEntry(
        [name + (rating ? ' · ' + rating + '/5' : ''), note.trim()]
          .filter(Boolean)
          .join('\n'),
        new Date(),
        user,
        [],
        true,
      )
      setState('saved')
    } catch {
      setState('error')
    }
  }
  return (
    <Box className="gap-2">
      <Label className="text-white font-bold">How did it go?</Label>
      <Box className="flex-row gap-2">
        {[1, 2, 3, 4, 5].map((n) => (
          <Button
            key={n}
            accessibilityRole="button"
            accessibilityLabel={n + ' out of 5'}
            accessibilityState={{ selected: n === rating }}
            className={`flex-1 items-center rounded-lg py-3 ${n === rating ? 'bg-indigo-600' : 'bg-zinc-800'}`}
            onPress={() => setRating(n === rating ? 0 : n)}>
            <Label className="text-white font-bold">{n}</Label>
          </Button>
        ))}
      </Box>
      <Input
        testID="workout-note"
        multiline
        value={note}
        onChangeText={setNote}
        placeholder="Notes for next time"
        placeholderTextColor="#a1a1aa"
        className="bg-zinc-950 text-white p-3 rounded-xl"
      />
      <Button
        accessibilityRole="button"
        disabled={(!rating && !note.trim()) || state === 'saving'}
        onPress={save}
        className="py-2">
        <Label className="text-indigo-300 font-bold">
          {state === 'saving'
            ? 'Saving…'
            : state === 'error'
              ? 'Save failed. Retry'
              : 'Save to Journal'}
        </Label>
      </Button>
    </Box>
  )
}

export function WorkoutSummary(
  props: Props & { workout: Workout; openWeekly: () => void },
) {
  const { workout, today, data, user, openWeekly } = props
  const { history, status } = useReport(props)
  const report = workoutReport(history, workout.id, today)
  const { totals, previous, previousDay, rows, highs, duration, timed } = report
  const changes = workout.exercises.flatMap((exercise) => {
    const count = rows.filter((row) => row.exerciseId === exercise.id).length
    if (count === exercise.sets) return []
    return [
      exercise.name + ' · ' + count + ' of ' + exercise.sets + ' planned sets',
    ]
  })
  const [copy, setCopy] = useState('Copy summary')
  const copySummary = async () => {
    const lines = [
      workout.name + ' · ' + today,
      totals.sets +
        (totals.sets === 1 ? ' set · ' : ' sets · ') +
        totals.reps +
        ' reps',
      duration ? duration + (timed ? ' elapsed' : ' between logs') : '',
      totals.kg ? numberLabel(totals.kg) + ' kg volume' : '',
      totals.plates ? numberLabel(totals.plates) + ' plates volume' : '',
      ...rows.map((s) => movement(s) + ' · ' + formatSetSummary(s)),
    ]
    setCopy(
      (await copyLogsToClipboard(lines.filter(Boolean).join('\n')))
        ? 'Copied'
        : 'Retry copy',
    )
  }
  return (
    <Box
      testID="workout-summary"
      className="bg-zinc-900 rounded-2xl border border-zinc-800 p-4 gap-4">
      <Box className="gap-1">
        <Box className="flex-row gap-2 items-center">
          <CheckCircle2 color="#34d399" size={18} />
          <Label
            testID="main-display-status"
            className="text-emerald-400 font-bold">
            Workout Complete!
          </Label>
        </Box>
        <Label className="text-white text-2xl font-black">{workout.name}</Label>
        <Label className="text-zinc-400 text-sm">
          {dayLabel(today)}
          {duration
            ? ' · ' + duration + (timed ? ' elapsed' : ' between logs')
            : ''}
        </Label>
      </Box>
      <Training
        totals={totals}
        previous={previous}
        comparison={
          previousDay
            ? 'Change since ' + dayLabel(previousDay) + ' · same routine'
            : ''
        }
      />
      {status}
      <Highs highs={highs} />
      <ExerciseList sets={rows} />
      {!!changes.length && (
        <Box className="gap-1">
          <Label className="font-bold text-zinc-300 text-sm">
            Routine changes
          </Label>
          <Label className="text-zinc-400 text-sm">{changes.join('\n')}</Label>
        </Box>
      )}
      <Reflection name={workout.name} user={user} data={data} />
      <Box className="flex-row gap-2">
        <Button
          accessibilityRole="button"
          onPress={copySummary}
          className="flex-1 rounded-xl items-center bg-zinc-800 py-3">
          <Label className="font-bold text-white text-sm">{copy}</Label>
        </Button>
        <Button
          accessibilityRole="button"
          onPress={openWeekly}
          className="flex-1 rounded-xl items-center bg-indigo-600 py-3">
          <Label className="font-bold text-white text-sm">Weekly report</Label>
        </Button>
      </Box>
    </Box>
  )
}

export function WeeklyReport(props: Props & { back: () => void }) {
  const { data, today, back } = props
  const { weightLogs, calorieLogs, tdeeConfig, journalEntries, settings } = data
  const { history, status } = useReport(props)
  const [offset, setOffset] = useState(0)
  const [expanded, setExpanded] = useState<string>()
  const { current, previous } = useMemo(
    () =>
      weekReport(
        history,
        today,
        offset,
        weightLogs,
        calorieLogs,
        journalEntries,
        settings.statRemindersSleepEnd ?? 7,
      ),
    [
      history,
      today,
      offset,
      weightLogs,
      calorieLogs,
      journalEntries,
      settings.statRemindersSleepEnd,
    ],
  )
  const { weeks } = useTDEE(weightLogs, calorieLogs, tdeeConfig)
  const estimates = weeks.filter(
    (w) => toLocalYMD(w.weekStart) <= current.start && w.displayTDEE != null,
  )
  const last = estimates[estimates.length - 1]
  const maintenance =
    estimates.length >= 2 &&
    toLocalYMD(last.weekStart) === current.start &&
    last.weightDayCount &&
    last.calorieDayCount
      ? last.displayTDEE
      : null
  const energy = tdeeConfig?.energyUnit === 'kj' ? 'kJ' : 'kcal'
  const unit = tdeeConfig?.weightUnit ?? 'kg'
  const change = current.weightChange
  const range = (start: string, end: string) =>
    dayLabel(start) + (start === end ? '' : ' – ' + dayLabel(end))
  const checkDiff = current.checkIns - previous.checkIns
  const compare = range(previous.start, previous.end)
  const health = [
    ['Daily check-ins', current.checkIns + ' / ' + current.length],
    [
      'Weight change',
      change === null
        ? '—'
        : (change > 0 ? '+' : '') + change.toFixed(1) + ' ' + unit,
    ],
    [
      'Average intake',
      current.avgCalories === null
        ? '—'
        : numberLabel(current.avgCalories) + ' ' + energy,
    ],
    [
      'Estimated maintenance',
      maintenance ? numberLabel(maintenance) + ' ' + energy : '—',
    ],
    ['Journal days', String(current.journalDays)],
  ]
  return (
    <Scroll
      className="flex-1"
      contentContainerStyle={{ padding: 16, paddingBottom: 40 }}>
      <Box className="max-w-md mx-auto w-full gap-4">
        <Button
          accessibilityRole="button"
          onPress={back}
          className="flex-row items-center py-1">
          <ChevronLeft color="#a5b4fc" size={18} />
          <Label className="text-indigo-300 font-bold">Back</Label>
        </Button>
        <Label className="text-3xl text-white font-black">
          Weekly fitness report
        </Label>
        <Box className="flex-row items-center justify-between">
          <Button
            accessibilityRole="button"
            accessibilityLabel="Previous week"
            disabled={offset >= 8}
            onPress={() => setOffset(offset + 1)}
            className="p-3 bg-zinc-800 rounded-xl">
            <ChevronLeft color={offset >= 8 ? '#52525b' : 'white'} size={18} />
          </Button>
          <Box className="items-center gap-1">
            <Label className="text-indigo-300 font-bold text-xs uppercase">
              {offset === 0
                ? 'Week so far'
                : offset === 1
                  ? 'Last week'
                  : offset + ' weeks ago'}
            </Label>
            <Label
              testID="weekly-range"
              className="text-white font-bold text-base">
              {range(current.start, current.end)}
            </Label>
          </Box>
          <Button
            accessibilityRole="button"
            accessibilityLabel="Next week"
            disabled={offset === 0}
            onPress={() => setOffset(offset - 1)}
            className="p-3 bg-zinc-800 rounded-xl">
            <ChevronRight
              color={offset === 0 ? '#52525b' : 'white'}
              size={18}
            />
          </Button>
        </Box>
        <Box
          testID="weekly-training"
          className="bg-zinc-900 rounded-2xl p-4 gap-3">
          <Label className="text-white text-lg font-bold">Training</Label>
          {status ?? (
            <>
              {offset === 0 && (
                <Label className="text-indigo-200 text-sm">
                  Week in progress · {range(current.start, current.end)}
                </Label>
              )}
              <Highs highs={current.highs} />
              <Training
                weekly
                totals={current.totals}
                previous={previous.totals.sets ? previous.totals : null}
                comparison={'Change vs ' + compare}
              />
              {!current.sessions.length && (
                <Label className="text-zinc-400 text-sm">
                  No sets logged in this period.
                </Label>
              )}
              {current.sessions.map((session) => {
                const name =
                  data.workouts.find((w) => w.id === session.id)?.name ??
                  session.sets[0].exerciseName
                const show = expanded === session.key
                return (
                  <Box
                    key={session.key}
                    className="border-t border-zinc-800 pt-2 gap-2">
                    <Button
                      accessibilityRole="button"
                      accessibilityState={{ expanded: show }}
                      onPress={() =>
                        setExpanded(show ? undefined : session.key)
                      }
                      className="flex-row items-center py-2 gap-2">
                      <Label className="text-zinc-400 text-xs">
                        {dayLabel(session.day)}
                      </Label>
                      <Label className="text-white font-semibold flex-1 text-sm">
                        {name}
                      </Label>
                      <Label className="text-indigo-300 text-xs font-bold">
                        {session.sets.length}{' '}
                        {session.sets.length === 1 ? 'set' : 'sets'}{' '}
                        {show ? '−' : '+'}
                      </Label>
                    </Button>
                    {show && <ExerciseList sets={session.sets} />}
                  </Box>
                )
              })}
            </>
          )}
        </Box>
        <Box
          testID="weekly-health"
          className="rounded-2xl bg-zinc-900 p-4 gap-3">
          <Label className="text-white text-lg font-bold">Daily stats</Label>
          {health.map(([title, value]) => (
            <Box className="flex-row justify-between gap-2" key={title}>
              <Label className="text-zinc-300 text-sm">{title}</Label>
              <Label className="text-white font-bold text-sm">{value}</Label>
            </Box>
          ))}
          <Box className="border-t border-zinc-800 pt-3 gap-1">
            <Label className="text-zinc-400 text-xs">
              {current.weightDays} weigh-ins · {current.calorieDays} intake logs
            </Label>
            <Label className="text-zinc-400 text-xs">
              {checkDiff === 0
                ? 'Same number of complete check-ins'
                : Math.abs(checkDiff) +
                  (checkDiff > 0 ? ' more' : ' fewer') +
                  ' complete check-in' +
                  (Math.abs(checkDiff) === 1 ? '' : 's')}{' '}
              vs {compare}
            </Label>
          </Box>
        </Box>
        <Label className="text-zinc-400 text-xs leading-snug">
          Each routine logged on a day counts as one workout. Weight change uses
          the first and last weigh-ins. Missing days are excluded from averages.
        </Label>
      </Box>
    </Scroll>
  )
}
