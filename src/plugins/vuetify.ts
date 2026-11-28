import { createVuetify } from 'vuetify'
import { aliases, mdi } from 'vuetify/iconsets/mdi'

// 该导入会被 vite-plugin-vuetify 重写到 src/styles/settings.scss
import 'vuetify/styles'

export const themePreferenceStorageKey = 'pid-viewer.theme'
const savedTheme = localStorage.getItem(themePreferenceStorageKey)

export default createVuetify({
  icons: {
    defaultSet: 'mdi',
    aliases,
    sets: { mdi },
  },
  defaults: {
    VTabs: { color: 'primary' },
    VTooltip: { location: 'bottom', openDelay: 0, closeDelay: 0, transition: 'fade-transition' },
  },
  theme: {
    defaultTheme: savedTheme === 'light' || savedTheme === 'dark' ? savedTheme : 'system',
    themes: {
      light: {
        dark: false,
        colors: {
          primary: '#4A6F99',
          secondary: '#64748B',
          background: '#EEF2F6',
          surface: '#FFFFFF',
          'surface-variant': '#E0E7EF',
          'on-background': '#263442',
          'on-surface': '#263442',
          'on-surface-variant': '#263442',
          'on-primary': '#FFFFFF',
          error: '#B54B4B',
          success: '#3B8060',
          warning: '#A67C32',
          info: '#527BA6',
          'chart-grid': '#D3DDE7',
          'chart-channel-4': '#806990',
          scrim: '#141A21',
        },
        variables: {
          'border-color': '#64748B',
        },
      },
      dark: {
        dark: true,
        colors: {
          primary: '#7DA5D4',
          secondary: '#9CAABA',
          background: '#141A21',
          surface: '#1E2732',
          'surface-variant': '#25313E',
          'on-background': '#D6DFE8',
          'on-surface': '#D6DFE8',
          'on-surface-variant': '#D6DFE8',
          'on-primary': '#141A21',
          error: '#D98B8B',
          success: '#82B69A',
          warning: '#D4B47C',
          info: '#8EADD0',
          'chart-grid': '#344353',
          'chart-channel-4': '#B3A1C9',
          scrim: '#141A21',
        },
        variables: {
          'border-color': '#9CAABA',
        },
      },
    },
  },
})
