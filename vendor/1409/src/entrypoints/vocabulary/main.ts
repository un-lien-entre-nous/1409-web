import { browser } from 'wxt/browser';
import { mountHistory } from './view';
import { CONFIG_KEYS, DEFAULT_CONFIG } from '~/core/config';
import { applyStyleConfig } from '~/page/view/styles';
import { loadConfig } from '~/services/settings-store';
import './style.css';
import '../content/style.css';

applyStyleConfig(DEFAULT_CONFIG);
const refreshAppearance = () => loadConfig().then(applyStyleConfig).catch(error => console.warn('[1409] History appearance:', error));
void refreshAppearance();
browser.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && CONFIG_KEYS.some(key => key in changes)) void refreshAppearance();
});

mountHistory(document, message => browser.runtime.sendMessage(message));
