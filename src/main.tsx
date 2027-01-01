import { render } from 'preact';
import { App } from './app';
import './styles.css';
import { initAuth } from './lib/auth';
import { initSync } from './lib/sync';
import { registerSW } from 'virtual:pwa-register';

registerSW({ immediate: true });

void initAuth().then(() => initSync());

render(<App />, document.getElementById('app')!);
