import {test} from 'node:test';
import assert from 'node:assert/strict';
import {normalizeRnpRowSettings,RNP_FINANCE_ROWS} from '../src/lib/rnpRowSettings.js';
test('ЯМ: новые метрики добавляются один раз, пользовательский выбор сохраняется',()=>{
  const settings=normalizeRnpRowSettings({visible:['sales','orders']},null,'ym');
  for(const id of [...RNP_FINANCE_ROWS,'actualRedemption']) assert.ok(settings.visible.includes(id));
  settings.visible=['sales','orders'];
  assert.deepEqual(normalizeRnpRowSettings(settings,null,'ym').visible,settings.visible);
});
