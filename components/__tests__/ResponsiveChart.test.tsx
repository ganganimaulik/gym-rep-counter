import React from 'react'
import { render, fireEvent } from '@testing-library/react-native'
import ResponsiveChart, { axisLabel } from '../ResponsiveChart'

jest.mock('react-native-chart-kit', () => ({
  LineChart: (props: object) =>
    require('react').createElement('View', { testID: 'line', ...props }),
}))

test('keeps the scale readable and marks the current week with an open point', () => {
  expect(axisLabel('36247')).toBe('36.2k')
  expect(axisLabel('1200000')).toBe('1.2M')
  expect(axisLabel('81.5')).toBe('81.5')
  const ui = render(
    <ResponsiveChart
      weekly
      height={170}
      chartConfig={{
        color: () => 'blue',
        propsForDots: { r: '4', stroke: 'blue' },
      }}
      data={{
        labels: ['Nov 4', 'Nov 11', 'Nov 18', 'Now'],
        datasets: [{ data: [0, 2, 3, 4] }],
      }}
    />,
  )
  fireEvent(ui.getByTestId('chart-frame'), 'layout', {
    nativeEvent: { layout: { width: 224 } },
  })
  const props = ui.getByTestId('line').props
  expect(props.width).toBe(224)
  expect(props.data.labels).toEqual(['Nov 4', '', '', 'Now'])
  expect(props.getDotProps(2, 1)).toEqual({ r: '4', stroke: 'blue' })
  expect(props.getDotProps(4, 3)).toEqual({
    r: '5',
    fill: '#18181b',
    stroke: 'blue',
  })
})
