import { desktopDesignComponents, desktopDesignTokens } from './desktop-design-tokens.mts';
import { desktopReferenceMappings } from './desktop-reference.mts';
import { nativeDesignBindings } from './native-design-bindings.mts';

export const androidPlatform = {
  platformId: 'android-aosp',
  name: 'Android AOSP',
  authority: 'Android の API、ライフサイクル、権限、ナビゲーション、WindowManager の契約を優先する。',
  namingRule: 'OSDK 型名は Android 接頭辞の PascalCase、属性は lowerCamelCase、レコード ID は kebab-case。ネイティブのクラス、Intent、パッケージ、リソース名は元の綴りを保持する。',
  precedence: 'AOSP → 固定版ネイティブモジュール／コンポーネント → Codex・Orca・Agent OS の体験参照 → Awai Design Token',
  referenceRule: '体験参照はホストまたは拡張点を明示する。参照製品の用語と表示名は、Android Component 名、HOME の解決、権限や処理の意味を変更しない。',
  experienceRoles: 'Codex は操作体験、Orca は機能比較、Agent OS は会話・エージェント・作業の責務設計の参照。',
  tokenRule: 'Awai Design Token は意味を持つ表示用途に適用する。Figma 変数名・CSS 変数名は表示への対応情報。',
};

const referencePages = {
  navigation: ['rail', 'native-extension'],
  search: ['apps', 'native-extension'],
  keyboard: ['navigation', 'platform-behavior'],
  'system-windows': ['navigation', 'platform-behavior'],
  'right-pane': ['workspace', 'host-boundary'],
  tabs: ['workspace', 'host-boundary'],
  bottom: ['workspace', 'host-boundary'],
  bots: ['manimani', 'app-owned'],
  voice: ['manimani', 'app-owned'],
} as const;

export function nativeAnchorFor(mappingId: string) {
  const [pageId, semanticScope] = referencePages[mappingId as keyof typeof referencePages] ?? ['workspace', 'app-owned'];
  return { nativeDesignBindingId: `launcher3-quickstep-${pageId}`, semanticScope };
}

const componentReferences = {
  shell: 'workspace', navigation: 'navigation', conversation: 'center', composer: 'composer', detail: 'right-pane',
  lists: 'hosts-ports', footer: 'bottom', dialog: 'right-pane', chrome: 'tabs',
} as const;

export const designComponentsWithReferences = desktopDesignComponents.map(component => ({
  ...component,
  referenceMappingId: componentReferences[component.componentId as keyof typeof componentReferences],
}));

export const desktopDesignTokenUses = designComponentsWithReferences.flatMap(component =>
  component.tokenIds.split(' ').map(tokenId => ({
    useId: `${component.componentId}-${tokenId}`,
    componentId: component.componentId,
    tokenId,
    name: `${component.name} · ${tokenId}`,
  })),
);

const bindings = new Set(nativeDesignBindings.map(row => row.bindingId));
const references = new Set(desktopReferenceMappings.map(row => row.mappingId));
const usedTokens = new Set(desktopDesignTokenUses.map(row => row.tokenId));
const tokenIds = new Set(desktopDesignTokens.map(row => row.tokenId));
if (desktopReferenceMappings.some(row => !bindings.has(nativeAnchorFor(row.mappingId).nativeDesignBindingId)) ||
    designComponentsWithReferences.some(row => !references.has(row.referenceMappingId)) ||
    [...usedTokens].some(id => !tokenIds.has(id)) || [...tokenIds].some(id => !usedTokens.has(id))) {
  throw new Error('Android design authority contains an unresolved native anchor, experience reference or token use');
}
