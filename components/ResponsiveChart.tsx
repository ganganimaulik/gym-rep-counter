import React, { useState } from 'react'
import { View } from 'react-native'
import { LineChart } from 'react-native-chart-kit'

type Props = Omit<React.ComponentProps<typeof LineChart>, 'width'> & {
  weekly?: boolean
}

export function axisLabel(value: string) {
  const n = Number(value)
  return Math.abs(n) >= 1000000
    ? Number((n / 1000000).toFixed(1)) + 'M'
    : Math.abs(n) >= 10000
      ? Number((n / 1000).toFixed(1)) + 'k'
      : value
}

export default function ResponsiveChart({ data, weekly, ...props }: Props) {
  const [width, setWidth] = useState(280)
  const labels = data.labels ?? []
  const last = labels.length - 1
  // Keep the first and last date. Health series may already omit some labels.
  const gap = Math.ceil((labels.length * 56) / Math.max(1, width - 64))
  let previous = -gap
  const spaced = labels.map((label, i) => {
    if (!label || (i !== last && (i - previous < gap || last - i < gap)))
      return ''
    previous = i
    return label
  })
  return (
    <View
      testID="chart-frame"
      onLayout={(e) => setWidth(Math.floor(e.nativeEvent.layout.width))}>
      {width > 0 && (
        <LineChart
          {...props}
          width={width}
          formatYLabel={axisLabel}
          data={{
            ...data,
            labels: spaced,
          }}
          getDotProps={
            weekly
              ? (_, i) => ({
                  ...props.chartConfig?.propsForDots,
                  ...(i === last ? { fill: '#18181b', r: '5' } : {}),
                })
              : undefined
          }
        />
      )}
    </View>
  )
}
