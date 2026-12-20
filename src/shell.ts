// Recognize only the canonical empty Vite mount document. Each token must
// start at the cursor and the entire input must match. Leave HTML recovery,
// entities, custom attributes, templates and content to parse5.
export function viteShell(code: string) {
  if (code.length > 8192 || /[\0&]|[^\S \t\r\n\f]|innerWidth|no-assetta|content-security-policy/i.test(code))
    return
  let at = 0
  function take(pattern: RegExp) {
    pattern.lastIndex = at
    const hit = pattern.exec(code)
    if (hit) at = pattern.lastIndex
    return hit
  }
  if (!take(/\s*<!doctype html>\s*<html(?: lang="[\w-]+")?>\s*<head>/iy)) return
  let headAt = at
  const icons: string[] = []
  const styleLinks: { href: string; start: number; end: number }[] = []
  const viewports: number[] = []
  for (;;) {
    take(/\s*/y)
    // Ordinary head annotations and non-executable metadata have no
    // resource edges. Do not skip conditional comments, escaped markup,
    // malformed terminators, arbitrary scripts or custom link attributes.
    const annotation = take(/<!-- ([^<>\[\]]*?) -->/y)
    if (annotation) {
      if (annotation[1].includes('--')) return
      continue
    }
    if (take(/<script type="application\/ld\+json">[^<]*<\/script>/y)) continue
    if (
      take(/<link rel="(?:canonical|preconnect)" href="https:\/\/[\w.-]+[\w./%-]*"(?: crossorigin)?\s*\/?>/y)
    )
      continue
    const meta = take(/<meta(?:\s+(?:name|content|charset|property)="[^"<>]*")+\s*\/?>/y)
    if (meta) {
      if (/\sname="viewport"/i.test(meta[0])) {
        if ((meta[0].match(/\sname="/gi) ?? []).length !== 1) return
        viewports.push(at)
      }
      headAt = at
      continue
    }
    if (take(/<title>[^<]*<\/title>/y)) continue
    // A plain external stylesheet is still part of the dependency graph.
    // Preserve source offsets and order. Leave entities, preload attributes,
    // media conditions and optional stylesheets to the full parser.
    const external = take(
      /<link href="(https:\/\/[\w.-]+\/[\w.?=,+:\/%-]+)" rel="stylesheet"(?: type="text\/css")?\s*\/?>/y,
    )
    if (external) {
      styleLinks.push({ href: external[1], start: external.index, end: at })
      continue
    }
    const icon = take(/<link\s+rel="icon"(?:\s+type="image\/[\w.+-]+")?\s+href="([/\w.-]+)"\s*\/?>/y)
    if (!icon) break
    icons.push(icon[1])
  }
  function moduleTag() {
    const tag = take(/<script\s+type="module"(?:\s+crossorigin)?\s+src="([/\w.-]+)"\s*><\/script>/y)
    return tag && { start: tag.index, src: tag[1], managed: false }
  }
  const built = moduleTag()
  take(/\s*/y)
  const modulePreloads: number[] = []
  while (built) {
    const link = take(/<link rel="modulepreload" crossorigin href="[/\w.-]+\.m?js"\s*\/?>/y)
    if (!link) break
    modulePreloads.push(link.index)
    take(/\s*/y)
  }
  const css = take(/<link rel="stylesheet" crossorigin href="([/\w.-]+\.css)"\s*\/?>/y)
  if (css) styleLinks.push({ href: css[1], start: css.index, end: at })
  take(/\s*/y)
  const headEnd = at
  if (!take(/<\/head>\s*<body(?: class="[^"<>]*"| style="background-color:\s*#[a-fA-F0-9]{3,8};?")?>\s*/y))
    return
  const inline = take(/<script>([^<]*)<\/script>\s*/y)?.[1].replace(/\r\n?/g, '\n')
  const mount = take(/<div id="([\w-]+)"><\/div>\s*/y)
  if (!mount) return
  const entry = built || moduleTag()
  if (!entry || !take(/\s*<\/body>\s*<\/html>\s*$/y)) return
  const id = mount[1],
    start = mount.index + 5
  const attr = { name: 'id', value: id, start, end: start + id.length + 5 }
  return {
    inline,
    headAt,
    headEnd,
    icons,
    viewports,
    styleLinks,
    modulePreloads,
    entry,
    built: !!built,
    id,
    attr,
  }
}
