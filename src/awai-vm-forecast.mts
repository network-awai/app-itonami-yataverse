export const resources = ['cpu', 'ram', 'disk', 'gpu', 'outbound'];

export function forecastAwaiVm(input) {
  function number(value, max) {
    if (!Number.isFinite(value) || value < 0 || value > max) {
      throw new RangeError('Expected a nonnegative bounded number.');
    }
    return value;
  }

  if (input?.schema !== 'awai.vm.forecast.v1') throw new TypeError('Unsupported forecast input.');
  const availability = number(input.availability, 1);
  const utilization = number(input.utilization, 1);
  const fee = number(input.fee, 1);
  const idleWatts = number(input.idleWatts, 100_000);
  const additionalLoadWatts = number(input.additionalLoadWatts, 100_000);
  const electricity = number(input.electricityJpyPerKwh, 10_000);
  const unitHours = Object.fromEntries(resources.map(key => {
    const capacity = number(input.capacity?.[key], 1_000_000);
    const rate = number(input.rateJpy?.[key], 10_000);
    return [key, capacity * rate * availability * utilization];
  }));
  const grossHourly = Object.values(unitHours).reduce((sum, value) => sum + value, 0);
  const costHourly = (idleWatts + additionalLoadWatts * utilization) * availability / 1000 * electricity;
  const periods = Object.fromEntries([['1h', 1], ['1day', 24], ['1month', 720]].map(([key, hours]) => {
    const breakdown = Object.fromEntries(Object.entries(unitHours).map(([name, value]) => [name, value * hours]));
    const gross = grossHourly * hours;
    const fees = gross * fee;
    const energy = costHourly * hours;
    return [key, { hours, gross, fees, energy, net: gross - fees - energy, breakdown }];
  }));
  return { schema: 'awai.vm.forecast.result.v1', currency: 'JPY', periods };
}
