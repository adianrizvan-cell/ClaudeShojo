import type { ShojoApi } from '../shared/ipc'

declare global {
  interface Window {
    shojo: ShojoApi
  }
}
export {}
