import data from '../data/bench.json'
export const projectList = data.projects
export const routeList = (zh: boolean) =>
  projectList.map(({ slug }) => ({ params: { slug }, props: { zh, slug } }))
export type Project = (typeof projectList)[number]
export type View = Project['views'][number]
export const bank = projectList.find((p) => p.slug === 'hoobank')!
export const frameworks = { react: 'React', vue: 'Vue', html: 'HTML' }
export const bytes = (n: number) =>
  n >= 1_000_000 ? (n / 1e6).toFixed(2) + ' MB' : n >= 1000 ? (n / 1000).toFixed(1) + ' kB' : n + ' B'
export const percent = (a: number, b: number) => ((1 - b / a) * 100).toFixed(1) + '%'
export const statusName = (zh: boolean, s: string) =>
  s === 'passed'
    ? zh
      ? '可比较'
      : 'Comparable'
    : s === 'failed'
      ? zh
        ? '验证失败'
        : 'Failed'
      : zh
        ? '数据不完整'
        : 'Incomplete'
export const mobile = bank.views[0]
export const first = mobile.before.metrics
export const last = mobile.after.metrics
