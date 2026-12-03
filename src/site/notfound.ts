/** 404 page: same look and theme as the website, no Firebase, a few lines of JS. */
import '../styles/theme.css';
import '../styles/tokens-dark.css';
import '../styles/site.css';
import '../styles/energy.css';
import '../styles/site-v3.css';
import { themeToggle, watchTheme } from '../ui/theme';

watchTheme();
document.querySelector('.nf-actions')?.append(themeToggle('theme-toggle'));
