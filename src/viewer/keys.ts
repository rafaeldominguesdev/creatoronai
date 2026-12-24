// Os atalhos são escritos com os símbolos do Mac; no Windows viram os nomes que estão no teclado de lá.
export const mac = navigator.userAgent.includes("Mac");
export const keys = (text: string) =>
  mac
    ? text
    : text
        .replace(/⇧⌘/g, "Ctrl+Shift+")
        .replace(/[⌘⌃]/g, "Ctrl+")
        .replace(/⇧(?=\S)/g, "Shift+")
        .replace(/⇧/g, "Shift")
        .replace(/⌫/g, "Del");

// Último pedaço do caminho, com a barra do Mac ou a do Windows.
export const fileName = (path: string) => path.split(/[/\\]/).pop()!;
