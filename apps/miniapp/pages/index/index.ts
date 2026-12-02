import { getPublicHome, type HomeSection } from '../../services/home';
import { resolveHomeTargetUrl } from './home-navigation';
import { clearFailedHeroMedia, homeDisplaySections } from './home-display';
import { isPublicAiCreationEnabled } from '../../config';
Page({
  requestVersion: 0,
  wasHidden: false,
  pageClosed: false,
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
  onShow() {
    if (this.pageClosed || !this.wasHidden) return;
    this.wasHidden = false;
    void this.loadHome();
  },
  onHide() {
    this.wasHidden = true;
    this.requestVersion++;
    this.setData({ sections: [], loading: false });
  },
  onUnload() {
    this.pageClosed = true;
    this.wasHidden = true;
    this.requestVersion++;
    this.setData({ sections: [], loading: false });
  },
  async loadHome() {
    if (this.pageClosed || this.wasHidden) return;
    const version = ++this.requestVersion;
    this.setData({ loading: true, error: false });
    try {
      const home = await getPublicHome();
      if (this.pageClosed || this.wasHidden || version !== this.requestVersion) return;
      this.setData({
        loading: false,
        pageTitle: home.page.title,
        sections: homeDisplaySections(home.sections),
      });
    } catch {
      if (this.pageClosed || this.wasHidden || version !== this.requestVersion) return;
      this.setData({ loading: false, error: true, sections: [] });
    }
  },
  openShop() {
    if (this.pageClosed || this.wasHidden || this.data.loading) return;
    void wx.navigateTo({ url: '/pages/shop/shop' });
  },
  retry() {
    void this.loadHome();
  },
  mediaError(event: WechatMiniprogram.TouchEvent) {
    if (this.pageClosed || this.wasHidden) return;
    const index = Number(event.currentTarget.dataset.index);
    const sectionId = String(event.currentTarget.dataset.id ?? '');
    const failedUrl = String(event.currentTarget.dataset.src ?? '');
    const sections = clearFailedHeroMedia(this.data.sections, index, sectionId, failedUrl);
    if (sections !== this.data.sections) this.setData({ sections });
  },
  openAction(event: WechatMiniprogram.TouchEvent) {
    if (this.pageClosed || this.wasHidden || this.data.loading) return;
    const target = String(event.currentTarget.dataset.target ?? '');
    if (!target) return;
    void wx.navigateTo({ url: resolveHomeTargetUrl(target, isPublicAiCreationEnabled()) });
  },
});
