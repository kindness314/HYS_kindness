export function announcementText(markdown: string) {
  return markdown
    .replace(/^([ \t]*)[-+*][ \t]+/gm, "$1• ")
    .replace(/^([ \t]*\d+)\)[ \t]+/gm, "$1. ")
    .replace(/^ {0,3}#{1,6}[ \t]+/gm, "")
    .replace(/(!?)\[([^\]\n]+)\]\(((?:[^()\n]|\([^()\n]*\))*)\)/g, (_, image: string, label: string, destination: string) => {
      const url = destination.trim().match(/^<?(https?:\/\/[^>\s]+)/i)?.[1]
      return image || !url ? label : `${label} (${url})`
    })
    .replace(/<(https?:\/\/[^>\s]+)>/g, "$1")
    .replace(/(\*\*|__)(\S(?:[^\n]*?\S)?)\1/g, "$2")
}
