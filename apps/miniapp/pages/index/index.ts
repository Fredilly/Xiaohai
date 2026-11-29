import { getPublicHome, type HomeSection } from '../../services/home';
import { resolveHomeTargetUrl } from './home-navigation';
import { clearFailedHeroMedia, homeDisplaySections } from './home-display';
import { isPublicAiCreationEnabled } from '../../config';
Page({
  data: {
    loading: true,
    error: false,
    pageTitle: '小海童话',
    sections: [] as HomeSection[],
    aiCreationEnabled: isPublicAiCreationEnabled(),
  },
  onLoad() {
    void this.loadHome();
  },
  async loadHome() {
    this.setData({ loading: true, error: false });
    try {
      const home = await getPublicHome();
      this.setData({
        loading: false,
        pageTitle: home.page.title,
        sections: homeDisplaySections(home.sections),
      });
    } catch {
      this.setData({ loading: false, error: true, sections: [] });
    }
  },
  openShop() {
    void wx.navigateTo({ url: '/pages/shop/shop' });
  },
  retry() {
    void this.loadHome();
  },
  mediaError(event: WechatMiniprogram.TouchEvent) {
    const index = Number(event.currentTarget.dataset.index);
    const sectionId = String(event.currentTarget.dataset.id ?? '');
    const failedUrl = String(event.currentTarget.dataset.src ?? '');
    const sections = clearFailedHeroMedia(this.data.sections, index, sectionId, failedUrl);
    if (sections !== this.data.sections) this.setData({ sections });
  },
  openAction(event: WechatMiniprogram.TouchEvent) {
    const target = String(event.currentTarget.dataset.target ?? '');
    if (!target) return;
    void wx.navigateTo({ url: resolveHomeTargetUrl(target, isPublicAiCreationEnabled()) });
  },
});
