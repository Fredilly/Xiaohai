export function resolveHomeTargetUrl(target: string, aiCreationEnabled = true) {
  if (target === 'shop') return '/pages/shop/shop';
  if (target === 'ai' || target === 'story-create')
    return aiCreationEnabled
      ? '/pages/story-create/story-create'
      : '/pages/story-works/story-works';
  if (target === 'picture-books') return '/pages/picture-books/picture-books';
  if (target === 'animations') return '/pages/animations/animations';
  return `/pages/feature/feature?key=${encodeURIComponent(target)}`;
}
