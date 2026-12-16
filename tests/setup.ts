// jsdom no implementa window.scrollTo y avisa por consola; se sustituye por un stub mudo.
Object.defineProperty(window, 'scrollTo', { value: () => {}, writable: true, configurable: true })
