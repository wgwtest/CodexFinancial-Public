export function bindBacktestForm(form, { state, actions, api, openReplay, toast }) {
  const names = { strategyFile: 'backtestStrategyFile', capital: 'backtestCapital', from: 'backtestFrom', to: 'backtestTo' };
  const button = form.querySelector('[type="submit"]');
  const busy = value => {
    actions.setBacktestForm({ backtestPending: value });
    const activeButton = document.querySelector('#backtest-form [type="submit"]');
    if (!activeButton) return;
    for (const field of activeButton.form.elements) field.disabled = value;
    activeButton.setAttribute('aria-busy', String(value));
    activeButton.textContent = value ? '正在回测…' : state.backtestDirty ? '重新运行回测' : '运行回测';
  };
  form.oninput = e => {
    const field = names[e.target.name];
    if (field) {
      actions.setBacktestForm({ [field]: e.target.value, backtestDirty: true });
      button.textContent = '重新运行回测';
      document.querySelector('.strategy-performance')?.setAttribute('data-draft', 'true');
    }
  };
  form.onsubmit = async e => {
    e.preventDefault();
    if (button.disabled || state.backtestPending) return;
    const data = new FormData(form);
    const command = {
      strategyFile: data.get('strategyFile'), capital: Number(data.get('capital')),
      from: data.get('from') || undefined, to: data.get('to') || undefined,
    };
    busy(true);
    try {
      const run = await api.runBacktest(command);
      actions.addBacktestRun(run);
      openReplay(run.id);
    } catch (error) {
      toast(error.message);
    } finally {
      busy(false);
    }
  };
}
