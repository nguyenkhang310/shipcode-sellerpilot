import { StyleSheet } from 'react-native';
import { createMobileStyles } from './mobileStyles';
import { LIGHT_IOS } from './tokens';

// Keep the input's font/line/padding identical to its measurement mirror.
// The browser layout has no mobile safe-area spacer or floating bottom dock.
export function createExtensionStyles(base: ReturnType<typeof createMobileStyles>, colors: typeof LIGHT_IOS) {
  return {...base, ...StyleSheet.create({
    chat: {...base.chat, minHeight: 0},
    chatScroll: {...base.chatScroll, paddingHorizontal: 14, paddingTop: 16, paddingBottom: 12},
    chatEmpty: {...base.chatEmpty, paddingTop: 20, paddingBottom: 16},
    welcomeTitle: {...base.welcomeTitle, fontSize: 23, lineHeight: 30, letterSpacing: -.6},
    promptList: {...base.promptList, marginTop: 18, borderRadius: 16},
    prompt: {...base.prompt, minHeight: 54, paddingHorizontal: 12, paddingVertical: 8, gap: 11},
    promptText: {...base.promptText, fontSize: 14, lineHeight: 19},
    promptHint: {...base.promptHint, fontSize: 12, lineHeight: 16},
    iconTile: {...base.iconTile, width: 32, height: 32, borderRadius: 10},
    thread: {...base.thread, gap: 18},
    userBubble: {...base.userBubble, paddingHorizontal: 13, paddingVertical: 9, borderRadius: 16},
    userText: {...base.userText, fontSize: 14, lineHeight: 21},
    markdown: {...base.markdown, fontSize: 14, lineHeight: 22},
    circleButton: {...base.circleButton, width: 34, height: 34, borderRadius: 17},
    composerArea: {...base.composerArea, paddingHorizontal: 12, paddingTop: 8},
    composer: {...base.composer, borderRadius: 24, minHeight: 50, padding: 5, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.separator},
    composerPlus: {...base.composerPlus, width: 38, height: 38, marginBottom: 1},
    send: {...base.send, width: 38, height: 38, marginBottom: 1},
    caption: {...base.caption, fontSize: 12, lineHeight: 18},
    primaryButton: {...base.primaryButton, minHeight: 38, borderRadius: 19, paddingVertical: 8, paddingHorizontal: 14},
    secondaryButton: {...base.secondaryButton, minHeight: 38, borderRadius: 19, paddingVertical: 8, paddingHorizontal: 14},
    primaryText: {...base.primaryText, fontSize: 13, lineHeight: 19},
    secondaryText: {...base.secondaryText, fontSize: 13, lineHeight: 19},
    listTitle: {...base.listTitle, fontSize: 14, lineHeight: 20},
    card: {...base.card, borderRadius: 16, padding: 14},
    proposal: {...base.proposal, borderRadius: 16},
    proposalBody: {...base.proposalBody, padding: 14},
    proposalActions: {...base.proposalActions, paddingHorizontal: 14, paddingBottom: 14},
    errorCard: {...base.errorCard, padding: 12, borderRadius: 14, marginVertical: 8, gap: 8},
    draftImage: {...base.draftImage, height: 180},
    attachmentScroller: {...base.attachmentScroller, height: 84, maxHeight: 84},
    attachmentPreview: {...base.attachmentPreview, width: 64, height: 64},
    historyDrawer: {...base.historyDrawer, maxWidth: 340},
  })};
}
