import { FileCode2, Terminal } from 'lucide-react'
import type { Language } from './Layout'
export function Command() {
  return (
    <code className="cmd">
      <Terminal size={17} />
      npm install -D assettally
    </code>
  )
}
const options = [
  ['React', 'react', '@vitejs/plugin-react'],
  ['Vue', 'vue', '@vitejs/plugin-vue'],
  ['HTML', '', ''],
]
export function Config({ zh }: Language) {
  return (
    <fieldset className="codebox switches">
      <legend className="sr">{zh ? '选择框架' : 'Choose a framework'}</legend>
      {options.map(([name], i) => (
        <label key={name}>
          <input name="framework" value={name} type="radio" defaultChecked={i === 0} />
          {name}
        </label>
      ))}
      <small>
        <FileCode2 size={15} />
        vite.config.ts
      </small>
      {options.map(([name, plugin, source]) => (
        <pre className="panel" key={name}>
          <code>
            <b>import</b>
            {' { defineConfig } '}
            <b>from</b> <i>'vite'</i>
            {'\n'}
            {plugin && (
              <>
                <b>import</b> {plugin} <b>from</b> <i>'{source}'</i>
                {'\n'}
              </>
            )}
            <mark>
              <b>import</b> assetTally <b>from</b> <i>'assettally/vite'</i>
            </mark>
            {'\n\n'}
            <b>export default</b> defineConfig({'{\n  plugins: ['}
            {plugin && plugin + '(), '}
            <mark>assetTally()</mark>
            {'],\n})'}
          </code>
        </pre>
      ))}
    </fieldset>
  )
}
