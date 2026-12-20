import { componentFixture, sizes } from './fixtures.mjs'

export const repeatedSize = '(min-width: 72rem) 32vw, (min-width: 48rem) 48vw, (min-width: 30rem) 80vw, 94vw'
export async function repeatedCards(f) {
  await componentFixture(f, 'vue')
  await f.put('bg.css', '')
  await f.put(
    'App.vue',
    `<script setup lang="ts">
 import UserCard from './Card.vue'
 const assetTallySizes0 = 'keep'
 </script><template><main>{{assetTallySizes0}}
 <UserCard card-image="/hero.png" /><UserCard card-image="/hero.png" />
 <UserCard card-image="/hero.png" /><UserCard card-image="/hero.png" />
 </main></template>`,
  )
  return f.run({ images: { ...sizes, sizes: repeatedSize } })
}
