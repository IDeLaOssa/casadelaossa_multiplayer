// sessionStorage puede no existir o fallar (modo privado): entonces se sigue sin él.

export function storageGet(k: string): string | null {
  try {
    return sessionStorage.getItem(k)
  } catch {
    return null
  }
}

export function storageSet(k: string, v: string): void {
  try {
    sessionStorage.setItem(k, v)
  } catch {
    /* sin almacenamiento */
  }
}

export function storageRemove(k: string): void {
  try {
    sessionStorage.removeItem(k)
  } catch {
    /* sin almacenamiento */
  }
}
