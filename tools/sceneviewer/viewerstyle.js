//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;


//==============================================================================
// 씬 에디터의 모양. (바깥 글꼴과 그림 없이 이 글 하나)
// - 바탕은 무채색이다. 씬의 색을 물들여 보이게 하지 않으려고 색은 고른 것(금색)과 축(빨강, 초록, 파랑)에만 쓴다.
//==============================================================================
const STYLE_TEXT = `
:root {
	color-scheme: dark;
	--ground: #161617; --panel: #1f1f20; --field: #2a2a2c; --fieldHover: #343437; --line: #101011; --edge: #38383b;
	--text: #e9e7e2; --quiet: #aeaba4; --gold: #dcb869; --goldText: #221a08; --goldWash: rgba(220,184,105,0.17); --danger: #f08a7c; --prefab: #7db4f0; --axisX: #ee6a6f; --axisY: #8fcf5b; --axisZ: #5aa3f5;
	--row: 26px; --font: -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Segoe UI", "Malgun Gothic", "Noto Sans KR", Roboto, sans-serif;
}
*, *::before, *::after { box-sizing: border-box; }
[hidden] { display: none !important; }
html, body { margin: 0; height: 100%; overflow: hidden; background: var(--ground); }
body { color: var(--text); font: 13px/1.4 var(--font); -webkit-font-smoothing: antialiased; overscroll-behavior: none; }
button, input { font: inherit; color: inherit; letter-spacing: inherit; }
button { border: 0; background: none; padding: 0; margin: 0; cursor: default; }
h1, h2, h3, p, dl, dd { margin: 0; }
:focus { outline: none; }
:focus-visible { outline: 2px solid var(--gold); outline-offset: -1px; }
.icon { flex: none; display: block; }

.app { position: fixed; inset: 0; display: flex; flex-direction: column; user-select: none; -webkit-user-select: none; }
.body { flex: 1; min-height: 0; display: flex; position: relative; }
.panel { background: var(--panel); display: flex; flex-direction: column; min-width: 0; min-height: 0; overflow: hidden; }
.hierarchyPanel { width: var(--hierarchy); flex: none; }
.inspectorPanel { width: var(--inspector); flex: none; }
.assetPanel { height: var(--assets); flex: none; }
.centerColumn { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.viewportHolder { flex: 1; min-height: 0; position: relative; background: #000; overflow: hidden; }
.sceneViewport, .viewportCanvas, .viewportOverlay { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
.viewportOverlay { touch-action: none; }
.app:not(.hasHierarchy) .hierarchyPanel, .app:not(.hasHierarchy) .hierarchySplitter, .app:not(.hasInspector) .inspectorPanel, .app:not(.hasInspector) .inspectorSplitter, .app:not(.hasAssets) .assetPanel, .app:not(.hasAssets) .assetsSplitter { display: none; }
.splitter { flex: none; background: var(--line); position: relative; z-index: 2; touch-action: none; }
.splitter::after { content: ""; position: absolute; inset: -3px; }
.hierarchySplitter, .inspectorSplitter { width: 2px; cursor: col-resize; }
.assetsSplitter { height: 2px; cursor: row-resize; }
.splitter:hover, .splitter:active { background: var(--gold); }
.drawerShade { display: none; }

/* 위의 막대. */
.topBar { flex: none; background: var(--panel); border-bottom: 2px solid var(--line); }
.menuRow { display: flex; align-items: center; height: 36px; padding: 0 8px 0 12px; gap: 6px; position: relative; }
.brand { display: flex; align-items: center; gap: 7px; font-weight: 650; white-space: nowrap; margin-right: 8px; }
.brand .icon { color: var(--gold); }
.menuBar { display: flex; }
.menuButton { height: 26px; padding: 0 9px; border-radius: 4px; }
.menuButton:hover, .menuButton.isOpen { background: var(--fieldHover); }
.app:not(.isCompact) .wholeMenuButton { display: none; }
.documentTitle { flex: 1; min-width: 0; display: flex; justify-content: center; align-items: baseline; gap: 8px; white-space: nowrap; overflow: hidden; }
.documentTitle strong { font-weight: 600; overflow: hidden; text-overflow: ellipsis; }
.dirtyMark { color: var(--gold); font-size: 12px; }
.modeSwitch { display: flex; background: var(--ground); border-radius: 6px; padding: 2px; }
.modeButton { display: flex; align-items: center; gap: 5px; height: 24px; padding: 0 10px; border-radius: 4px; color: var(--quiet); white-space: nowrap; }
.modeButton:hover { color: var(--text); }
.modeButton[aria-pressed=true] { background: var(--fieldHover); color: var(--text); }
.toolRow { display: flex; align-items: center; height: 40px; padding: 0 8px; gap: 14px; border-top: 1px solid var(--line); overflow-x: auto; scrollbar-width: none; }
.toolRow::-webkit-scrollbar { display: none; }
.toolGroup { display: flex; align-items: center; gap: 2px; flex: none; }
.toolGroup.snap { gap: 8px; }
.toolSpace { flex: 1; }
.isStarting .viewBar { display: none; }
.isViewing .toolRow { display: none; }
.button { display: inline-flex; align-items: center; justify-content: center; gap: 6px; min-width: 28px; height: 28px; padding: 0 6px; border-radius: 5px; color: var(--text); white-space: nowrap; flex: none; }
.button:hover { background: var(--fieldHover); }
.button:active { background: var(--edge); }
.button:disabled { opacity: 0.35; background: none; }
.button[aria-pressed=true] { color: var(--gold); background: var(--goldWash); }
.button.small { height: 26px; padding: 0 9px; background: var(--field); }
.button.small:hover { background: var(--fieldHover); }
.button.primary { background: var(--gold); color: var(--goldText); font-weight: 600; padding: 0 16px; }
.button.primary:hover { background: #ecca7f; }
.button.danger { color: var(--danger); padding: 0 12px; }
.spaceButton { padding: 0 9px; min-width: 92px; justify-content: flex-start; }
.addButton { padding: 0 11px 0 8px; background: var(--field); }
.saveButton { padding: 0 11px 0 8px; }
.saveButton.isDirty { background: var(--gold); color: var(--goldText); font-weight: 600; }
.saveButton.isDirty:hover { background: #ecca7f; }
.snapGroup { display: flex; align-items: center; gap: 2px; }
.snapGroup .numberField { width: 48px; height: 24px; }

/* 씬 화면 위에 뜨는 것. */
.viewBar { position: absolute; left: 10px; top: 10px; display: flex; gap: 4px; align-items: center; }
.viewBar .selectField, .viewBar .button { background: rgba(26,26,27,0.82); height: 28px; }
.viewBar .selectField { flex: 0 1 auto; width: auto; max-width: 190px; padding-left: 10px; }
.viewBar .selectText { flex: 1 0 auto; max-width: 140px; }
.viewBar .selectField:hover, .viewBar .button:hover { background: rgba(52,52,55,0.94); }
.viewBar .button[aria-pressed=true] { color: var(--gold); }
.viewBar .leaveButton { background: var(--gold); color: var(--goldText); font-weight: 600; }
.viewBar .leaveButton:hover { background: #ecca7f; }
.walkLayer { position: absolute; inset: 0; z-index: 4; touch-action: none; cursor: crosshair; }
.walkLayer[hidden], .bakeBar[hidden] { display: none; }
.walkHint { position: absolute; left: 50%; top: 10px; transform: translateX(-50%); display: flex; align-items: center; gap: 10px; max-width: calc(100% - 24px); padding: 5px 6px 5px 12px; background: rgba(26,26,27,0.86); border-radius: 8px; }
.isWalking .viewBar, .isWalking .animationBar { display: none; }
.bakeBar { position: absolute; left: 50%; bottom: 66px; transform: translateX(-50%); z-index: 3; display: flex; align-items: center; gap: 10px; padding: 5px 6px 5px 12px; background: rgba(26,26,27,0.92); border-radius: 8px; white-space: nowrap; }
.bakeText { font-variant-numeric: tabular-nums; }
.bakeTrack { width: 140px; height: 4px; border-radius: 2px; background: var(--edge); overflow: hidden; }
.bakeAmount { height: 100%; width: 0; background: var(--gold); }
.inspectorDetail.isError { color: #ff9d8a; white-space: normal; }
.animationBar { position: absolute; left: 50%; bottom: 12px; transform: translateX(-50%); display: flex; align-items: center; gap: 8px; width: min(820px, calc(100% - 24px)); height: 44px; padding: 0 10px; background: rgba(26,26,27,0.92); border-radius: 8px; }
.animationName { max-width: 110px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--quiet); }
.animationBar .selectField { width: 128px; flex: none; }
.animationBar .numberField { width: 82px; flex: none; }
.playButton { color: var(--gold); }
.timeTrack { flex: 1; min-width: 60px; height: 28px; position: relative; touch-action: none; cursor: ew-resize; border-radius: 4px; }
.timeTrack::before { content: ""; position: absolute; left: 0; right: 0; top: 12px; height: 4px; border-radius: 2px; background: var(--edge); }
.timeFill { position: absolute; left: 0; top: 12px; height: 4px; width: var(--fill); border-radius: 2px; background: var(--gold); }
.timeFill::after { content: ""; position: absolute; right: -5px; top: -6px; width: 3px; height: 16px; border-radius: 2px; background: var(--text); transform: translateX(-4px); }
.timeText { font-variant-numeric: tabular-nums; min-width: 82px; text-align: right; color: var(--quiet); }

.startPanel { position: absolute; left: 50%; bottom: 28px; transform: translateX(-50%); width: min(900px, calc(100% - 32px)); max-height: calc(100% - 60px); overflow-y: auto; padding: 20px 22px 18px; background: rgba(27,27,28,0.95); border-radius: 10px; box-shadow: 0 18px 60px rgba(0,0,0,0.45); }
.startPanel header { display: flex; align-items: center; justify-content: space-between; }
.startPanel h1 { font-size: 21px; font-weight: 680; letter-spacing: -0.01em; }
.startPanel > p { color: var(--quiet); margin: 4px 0 14px; max-width: 62ch; user-select: text; }
.templateGrid { display: grid; grid-template-columns: repeat(7, 1fr); gap: 10px; }
.dialog .templateGrid { grid-template-columns: repeat(4, 1fr); gap: 14px; }
.templateCard { text-align: left; display: flex; flex-direction: column; border-radius: 6px; padding: 0 0 4px; }
.templateCard img { width: 100%; height: auto; aspect-ratio: 3 / 2; object-fit: cover; border-radius: 5px; display: block; background: var(--field); }
.templateCard:hover img { box-shadow: 0 0 0 2px var(--gold); }
.templateName { font-weight: 600; margin-top: 7px; }
.templateDetail { color: var(--quiet); font-size: 12px; line-height: 1.35; }
.startButtons { display: flex; align-items: center; gap: 12px; margin-top: 16px; color: var(--quiet); }
.startButtons .button { background: var(--field); padding: 0 14px 0 10px; height: 32px; }
.startButtons .button:hover { background: var(--fieldHover); }
.toastList { position: absolute; right: 12px; bottom: 12px; display: flex; flex-direction: column; gap: 8px; align-items: flex-end; max-width: min(460px, calc(100% - 24px)); z-index: 3; }
.app:has(.animationBar:not([hidden])) .toastList { bottom: 66px; }
.toast { display: flex; align-items: center; gap: 10px; padding: 8px 8px 8px 14px; background: rgba(38,38,40,0.97); border-radius: 7px; box-shadow: 0 6px 24px rgba(0,0,0,0.4); }
.toast > span { user-select: text; overflow-wrap: anywhere; }
.toast .small { background: var(--gold); color: var(--goldText); font-weight: 600; }
.toast.isError { background: #4a2521; }
.dropCover { position: absolute; inset: 8px; border: 2px solid var(--gold); border-radius: 10px; background: rgba(22,22,23,0.72); display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px; pointer-events: none; text-align: center; padding: 20px; z-index: 4; }
.dropCover strong { font-size: 26px; }

/* 칸의 머리. */
.panelHeader { flex: none; display: flex; align-items: center; gap: 6px; height: 36px; padding: 0 6px 0 8px; }
.searchField { flex: 1; min-width: 0; display: flex; align-items: center; gap: 6px; height: 26px; padding: 0 8px; background: var(--field); border-radius: 5px; color: var(--quiet); }
.searchField:focus-within { box-shadow: 0 0 0 1px var(--gold); }
.searchInput { flex: 1; min-width: 0; border: 0; background: none; padding: 0; outline: none !important; color: var(--text); }
.searchInput::placeholder { color: var(--quiet); }
.searchInput::-webkit-search-cancel-button { filter: grayscale(1) invert(1); }

/* 하이어라키. */
.treeScroll { flex: 1; min-height: 0; overflow-y: auto; position: relative; outline: none !important; padding-bottom: 40px; }
.treeSpace { position: relative; }
.treeRow { position: absolute; left: 0; right: 0; height: var(--row); display: flex; align-items: center; gap: 6px; padding-right: 4px; white-space: nowrap; }
.treeRow > .icon { color: var(--quiet); }
.treeRow:hover { background: var(--field); }
.treeRow.isSelected { background: var(--goldWash); }
.treeRow.isSelected > .icon, .treeRow.isSelected .treeName { color: var(--gold); }
.treeScroll:focus-visible .treeRow.isSelected { box-shadow: inset 2px 0 var(--gold); }
.treeRow.isDimmed .treeName, .treeRow.isDimmed > .icon { opacity: 0.45; }
.treeRow.isPrefab > .icon, .treeRow.isPrefab .treeName { color: var(--prefab); }
.treeRow.isMissing > .icon { color: var(--danger); }
.treeFold { width: 14px; height: 100%; display: grid; place-items: center; flex: none; color: var(--quiet); }
.treeFold.isOpen .icon { transform: rotate(90deg); }
.treeName { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.treeNote { color: var(--quiet); font-size: 12px; }
.treeButton { width: 22px; height: 22px; display: grid; place-items: center; border-radius: 4px; color: var(--quiet); opacity: 0; flex: none; }
.treeRow:hover .treeButton, .treeButton.isOn { opacity: 1; }
.treeButton:hover { background: var(--edge); color: var(--text); }
.treeRename { flex: 1; min-width: 0; height: 22px; border: 0; border-radius: 3px; background: var(--ground); padding: 0 5px; box-shadow: 0 0 0 1px var(--gold); outline: none; user-select: text; }
.treeDrop { position: absolute; right: 4px; border-top: 2px solid var(--gold); pointer-events: none; z-index: 1; }
.treeDrop.isInside { border: 2px solid var(--gold); border-radius: 4px; }
.treeScroll.isDragging { cursor: grabbing; }
.treeEmpty { padding: 14px 16px; color: var(--quiet); }

/* 애셋. */
.tabs { display: flex; gap: 2px; }
.tab { height: 26px; padding: 0 11px; border-radius: 5px; color: var(--quiet); white-space: nowrap; }
.tab:hover { color: var(--text); }
.tab[aria-selected=true] { background: var(--field); color: var(--text); }
.assetHint { flex: 1; min-width: 0; padding-left: 10px; color: var(--quiet); font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.assetGrid { flex: 1; min-height: 0; overflow-y: auto; display: grid; grid-template-columns: repeat(auto-fill, minmax(76px, 1fr)); gap: 4px; padding: 4px 8px 12px; align-content: start; }
.assetCard { display: flex; flex-direction: column; align-items: stretch; gap: 3px; padding: 4px 4px 5px; border-radius: 6px; min-width: 0; touch-action: manipulation; }
.assetCard:hover { background: var(--field); }
.assetCard.isSelected { background: var(--goldWash); }
.assetCard.isSelected .assetName { color: var(--gold); }
.assetPicture { aspect-ratio: 1; width: 100%; max-width: 80px; margin: 0 auto; display: grid; place-items: center; background: #252526; border-radius: 4px; overflow: hidden; color: var(--quiet); }
.assetPicture img { width: 100%; height: 100%; display: block; }
.assetCard.isMissing .assetPicture { color: var(--danger); }
.assetCard.isPrefab .assetName { color: var(--prefab); }
.assetName { font-size: 12px; line-height: 1.25; text-align: center; overflow: hidden; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow-wrap: anywhere; }
.assetEmpty { grid-column: 1 / -1; color: var(--quiet); padding: 14px 8px; }
.isPlacing, .isPlacing * { cursor: grabbing !important; }

/* 인스펙터. */
.inspectorBody { flex: 1; min-height: 0; overflow-y: auto; padding-bottom: 60px; scrollbar-gutter: stable; }
.inspectorHeader { display: flex; align-items: center; gap: 8px; min-height: 42px; padding: 6px 10px; }
.inspectorHeader > .icon { color: var(--gold); }
.inspectorHeader.isPrefab > .icon { color: var(--prefab); }
.nameInput { flex: 1; min-width: 0; height: 28px; border: 0; border-radius: 5px; background: var(--field); padding: 0 9px; font-weight: 600; user-select: text; }
.nameText { font-weight: 600; font-size: 14px; }
.inspectorDetail { padding: 0 12px 8px 36px; color: var(--quiet); overflow-wrap: anywhere; }
.section { border-top: 1px solid var(--line); }
.sectionHeader { display: flex; align-items: center; gap: 7px; width: 100%; height: 32px; padding: 0 10px; font-weight: 620; text-align: left; }
.sectionHeader:hover { background: var(--field); }
.sectionHeader .icon { transform: rotate(90deg); color: var(--quiet); }
.section.isFolded .sectionHeader .icon { transform: none; }
.section.isFolded .sectionBody { display: none; }
.sectionBody { padding: 2px 8px 12px 10px; }
.row { display: flex; align-items: center; min-height: 30px; gap: 8px; position: relative; }
.rowLabel { width: 38%; max-width: 128px; flex: none; color: var(--quiet); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.row.isChanged > .rowLabel { color: var(--text); }
.rowField { flex: 1; min-width: 0; display: flex; align-items: center; gap: 4px; }
.row .resetButton { width: 20px; min-width: 20px; height: 20px; padding: 0; color: var(--gold); visibility: hidden; }
.row.isChanged .resetButton { visibility: visible; }
.row.isWide { flex-wrap: wrap; row-gap: 3px; padding: 3px 0; }
.row.isWide > .rowLabel { width: auto; max-width: none; flex: 1; order: 0; }
.row.isWide > .resetButton { order: 1; }
.row.isWide > .rowField { order: 2; flex: 1 0 100%; }
.infoText { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; user-select: text; font-variant-numeric: tabular-nums; }
.buttonRow { display: flex; flex-wrap: wrap; gap: 6px; padding: 5px 0; }
.inspectorBody > .buttonRow { padding: 0 10px 10px; }
.buttonRow .button { flex: 1 1 auto; }
.credit { overflow-wrap: anywhere; user-select: text; }
.notice { color: var(--quiet); font-size: 12px; padding: 4px 0; }

/* 조작 부품. */
.numberField { flex: 1; min-width: 0; height: 24px; display: flex; align-items: center; background: var(--field); border-radius: 4px; position: relative; overflow: hidden; cursor: ew-resize; touch-action: none; font-variant-numeric: tabular-nums; }
.numberField:hover { background: var(--fieldHover); }
.numberField.hasRange::before { content: ""; position: absolute; left: 0; top: 0; bottom: 0; width: var(--fill, 0%); background: rgba(220,184,105,0.22); border-right: 1px solid rgba(220,184,105,0.75); }
.numberField.isEditing { cursor: text; box-shadow: 0 0 0 1px var(--gold); background: var(--ground); }
.numberField.isEditing::before { display: none; }
.numberInput { flex: 1; min-width: 0; width: 0; height: 100%; border: 0; background: none; padding: 0 7px; position: relative; outline: none !important; cursor: inherit; pointer-events: none; text-align: right; user-select: text; }
.numberField.isEditing .numberInput { pointer-events: auto; }
.numberMark { padding-left: 7px; color: var(--quiet); position: relative; white-space: nowrap; font-size: 12px; }
.axisX .numberMark { color: var(--axisX); font-weight: 700; } .axisY .numberMark { color: var(--axisY); font-weight: 700; } .axisZ .numberMark { color: var(--axisZ); font-weight: 700; }
.numberUnit { padding-right: 7px; margin-left: -5px; color: var(--quiet); position: relative; }
.toggleField { width: 32px; height: 18px; border-radius: 9px; background: #48484c; position: relative; flex: none; transition: background 0.12s; }
.toggleKnob { position: absolute; left: 2px; top: 2px; width: 14px; height: 14px; border-radius: 50%; background: #d6d3cc; transition: transform 0.12s; }
.toggleField[aria-checked=true] { background: var(--gold); }
.toggleField[aria-checked=true] .toggleKnob { transform: translateX(14px); background: var(--goldText); }
.toggleField[aria-checked=mixed] .toggleKnob { transform: translateX(7px); }
.selectField { flex: 1; min-width: 0; width: 100%; height: 24px; display: flex; align-items: center; gap: 4px; padding: 0 5px 0 8px; background: var(--field); border-radius: 4px; text-align: left; }
.selectField:hover { background: var(--fieldHover); }
.selectText { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.selectField .icon { color: var(--quiet); }
.colorField { flex: 1; height: 24px; display: flex; align-items: center; gap: 8px; border-radius: 4px; background: var(--field); overflow: hidden; }
.colorField:hover { background: var(--fieldHover); }
.colorSwatch { width: 44px; height: 100%; flex: none; }
.colorText { font-variant-numeric: tabular-nums; }
.fileField { flex: 1; min-width: 0; height: 24px; display: flex; align-items: center; gap: 6px; padding: 0 8px; border-radius: 4px; background: var(--field); }
.fileField:hover { background: var(--fieldHover); }
.fileField.isEmpty { color: var(--quiet); }
.fileText { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.clearButton, .linkButton { height: 24px; min-width: 24px; padding: 0; }
.sunField { width: 78px; height: 78px; flex: none; border-radius: 50%; position: relative; background: radial-gradient(circle, #7fa9d6 0%, #5f86b4 45%, #38506f 88%, #22303f 100%); touch-action: none; cursor: grab; }
.sunHorizon { position: absolute; inset: 10%; border: 1px solid rgba(255,255,255,0.28); border-radius: 50%; }
.sunKnob { position: absolute; width: 14px; height: 14px; margin: -7px 0 0 -7px; border-radius: 50%; background: #ffe9a8; box-shadow: 0 0 0 2px #7a5a12, 0 0 12px 3px rgba(255,225,140,0.8); }
.sunAngles { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 6px; padding-left: 6px; }
.sunAngles .numberField { flex: none; }

.textField { flex: 1; min-width: 0; width: 100%; height: 24px; border: 0; border-radius: 4px; background: var(--field); padding: 0 8px; user-select: text; }
.textField:hover { background: var(--fieldHover); }
.textField:focus { background: var(--ground); box-shadow: 0 0 0 1px var(--gold); outline: none; }
.textField::placeholder { color: var(--quiet); }
.textField.isWrong { box-shadow: 0 0 0 1px var(--danger); }
.brushGrid { display: grid; grid-template-columns: repeat(6, 1fr); gap: 3px; padding: 3px; margin: 2px 0 4px; border-radius: 6px; background: var(--ground); }
.brushGrid.isFour { grid-template-columns: repeat(4, 1fr); }
.brushButton { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 3px; height: 48px; min-width: 0; border-radius: 4px; color: var(--quiet); font-size: 11px; white-space: nowrap; overflow: hidden; }
.brushButton:hover { color: var(--text); background: var(--field); }
.brushButton[aria-pressed=true] { color: var(--gold); background: var(--goldWash); }
.terrainLayers { display: grid; grid-template-columns: repeat(auto-fill, minmax(58px, 1fr)); gap: 6px; padding: 3px 0 2px; }
.layerCard { display: flex; flex-direction: column; gap: 3px; min-width: 0; padding: 0; text-align: center; }
.layerPicture { display: grid; place-items: center; width: 100%; aspect-ratio: 1; border-radius: 5px; background-color: var(--field); background-size: cover; background-blend-mode: multiply; color: var(--quiet); box-shadow: inset 0 0 0 1px rgba(255,255,255,0.08); }
.layerCard:hover .layerPicture { box-shadow: inset 0 0 0 1px rgba(255,255,255,0.45); }
.layerCard[aria-pressed=true] .layerPicture { box-shadow: 0 0 0 2px var(--panel), 0 0 0 4px var(--gold); }
.layerCard[aria-pressed=true] .layerName { color: var(--gold); }
.layerCard.isAdding .layerPicture { background: none; box-shadow: inset 0 0 0 1px var(--edge); }
.layerCard.isAdding:hover .layerPicture { background: var(--field); color: var(--text); }
[data-row=tintRange] .colorText { display: none; }
[data-row=tintRange] .colorSwatch { width: 100%; }
.foliageTypes { grid-template-columns: repeat(auto-fill, minmax(66px, 1fr)); }
.foliageTypes.isDropTarget { outline: 1px dashed var(--gold); outline-offset: 3px; border-radius: 5px; }
.foliageTypes .layerPicture { position: relative; background-blend-mode: normal; }
.foliageCount { position: absolute; right: 3px; bottom: 3px; padding: 0 4px; border-radius: 3px; background: rgba(20,20,22,0.72); color: var(--text); font-size: 10px; line-height: 15px; }
.foliageCount:empty { display: none; }
.levelName + .numberField { flex: 0 0 72px; }
.levelName { flex: 1 1 0; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--quiet); font-size: 11px; }
.layerCard:disabled { opacity: 0.35; }
.layerName { font-size: 11px; color: var(--quiet); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.removeLayer { height: 24px; min-width: 26px; padding: 0; }
.terrainBody .row { min-height: 34px; } .terrainBody .rowLabel { max-width: none; } .terrainBody .numberField, .terrainBody .selectField { height: 28px; }
.dialogGuide { color: var(--quiet); font-size: 12px; padding-top: 10px; line-height: 1.55; }
.dataRow { display: flex; align-items: center; gap: 4px; min-height: 28px; }
.dataRow .textField:first-child { flex: 0 1 38%; }
.dataRow .button { height: 24px; min-width: 24px; padding: 0; }

/* 떠 있는 것. */
.popup { position: fixed; z-index: 30; background: #29292b; border-radius: 7px; box-shadow: 0 0 0 1px #000, 0 12px 40px rgba(0,0,0,0.55); max-height: calc(100vh - 16px); overflow-y: auto; }
.menu { padding: 5px; min-width: 190px; outline: none !important; }
.menuItem { display: flex; align-items: center; gap: 8px; width: 100%; min-height: 28px; padding: 0 10px; border-radius: 4px; text-align: left; white-space: nowrap; }
.menuItem:focus { background: var(--fieldHover); outline: none; }
.menuItem:disabled { opacity: 0.4; }
.menuItem.isDangerous { color: var(--danger); }
.menuMark { width: 14px; flex: none; color: var(--quiet); }
.menuItem[aria-checked=true] .menuMark { color: var(--gold); }
.menuText { flex: 1; }
.menuShortcut { color: var(--quiet); padding-left: 26px; font-size: 12px; }
.menuLine { height: 1px; background: #3b3b3e; margin: 5px 8px; }
.picker { width: 224px; padding: 10px; }
.pickerSquare { height: 150px; border-radius: 5px; position: relative; background: linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, var(--hue)); touch-action: none; cursor: crosshair; }
.pickerHue { height: 16px; margin: 12px 0; border-radius: 4px; position: relative; background: linear-gradient(to right, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00); touch-action: none; cursor: crosshair; }
.pickerKnob { position: absolute; width: 14px; height: 14px; margin: -7px 0 0 -7px; border: 2px solid #fff; border-radius: 50%; box-shadow: 0 0 0 1px #000; pointer-events: none; }
.pickerHue .pickerKnob { top: 50%; }
.pickerRow { display: flex; align-items: center; gap: 6px; color: var(--quiet); }
.pickerHex { flex: 1; min-width: 0; height: 26px; border: 0; border-radius: 4px; background: var(--ground); padding: 0 8px; color: var(--text); }
.dialog { border: 0; padding: 0; color: inherit; background: var(--panel); border-radius: 10px; box-shadow: 0 0 0 1px #000, 0 24px 80px rgba(0,0,0,0.6); max-width: calc(100vw - 24px); max-height: calc(100vh - 24px); overflow: auto; }
.dialog::backdrop { background: rgba(0,0,0,0.5); }
.dialog.wide { width: 780px; } .dialog.narrow { width: 420px; }
.dialogHeader { display: flex; align-items: center; justify-content: space-between; padding: 14px 12px 6px 20px; }
.dialogHeader h2 { font-size: 17px; font-weight: 650; }
.dialogBody { padding: 8px 20px 22px; }
.dialogText { padding: 2px 20px 8px; color: var(--quiet); }
.overwriteBody ul { margin: 10px 0 0; padding: 0 0 0 18px; color: var(--text); overflow-wrap: anywhere; }
.clearCount { padding: 12px 0 0; color: var(--text); }
.dialogButtons { display: flex; justify-content: flex-end; gap: 8px; padding: 12px 16px 16px; }
.dialogButtons .button { height: 32px; padding: 0 14px; }
.shortcutBody { display: grid; grid-template-columns: 1fr 1fr; gap: 18px 34px; }
.shortcutBody h3 { font-size: 14px; margin-bottom: 6px; color: var(--gold); }
.shortcutBody dl { display: grid; grid-template-columns: auto 1fr; gap: 6px 14px; align-items: center; }
.shortcutBody dt { display: flex; gap: 4px; justify-content: flex-end; }
.shortcutBody dd { color: var(--quiet); }
kbd { font: inherit; font-size: 12px; min-width: 22px; height: 21px; padding: 0 6px; display: inline-grid; place-items: center; border-radius: 4px; background: var(--fieldHover); box-shadow: 0 1px 0 #000; white-space: nowrap; }

.statusBar { flex: none; height: 26px; display: flex; align-items: center; gap: 12px; padding: 0 12px; background: var(--panel); border-top: 2px solid var(--line); font-size: 12px; color: var(--quiet); }
.statusText { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; user-select: text; }
.statusText.isError { color: var(--danger); }
.missingButton { height: 20px; color: var(--gold); font-size: 12px; }
.creditText { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; user-select: text; }
.statisticsText { display: flex; gap: 16px; white-space: nowrap; font-variant-numeric: tabular-nums; }
.statistic { display: flex; gap: 5px; }
.statistic b { font-weight: 500; color: var(--text); min-width: 2ch; text-align: right; }
::-webkit-scrollbar { width: 10px; height: 10px; }
::-webkit-scrollbar-thumb { background: #464649; border-radius: 5px; border: 2px solid transparent; background-clip: padding-box; }
::-webkit-scrollbar-corner { background: transparent; }

/* 좁은 창. (옆 칸은 화면 위로 덮는 서랍, 아래 칸은 밑에서) */
.isCompact .menuButton { display: none; }
.isCompact .brand span { display: none; }
.isCompact .brand { margin: 0; }
.isCompact .saveButton span { display: none; }
.isCompact .saveButton { padding: 0 8px; }
.isCompact .splitter { display: none; }
.isCompact .toolRow > .toolGroup:last-child { position: sticky; right: -8px; padding: 0 8px; background: var(--panel); box-shadow: -10px 0 12px var(--panel); }
.isCompact .hierarchyPanel, .isCompact .inspectorPanel { position: absolute; top: 0; bottom: 0; z-index: 12; width: min(340px, calc(100% - 44px)); box-shadow: 0 0 40px rgba(0,0,0,0.6); }
.isCompact .hierarchyPanel { left: 0; } .isCompact .inspectorPanel { right: 0; }
.isCompact .assetPanel { position: absolute; left: 0; right: 0; bottom: 0; z-index: 12; height: min(320px, 55%); box-shadow: 0 0 40px rgba(0,0,0,0.6); }
.isCompact.hasHierarchy .drawerShade, .isCompact.hasInspector .drawerShade { display: block; position: absolute; inset: 0; z-index: 11; background: rgba(0,0,0,0.35); }
.isCompact .startPanel { bottom: 12px; padding: 16px; }
.isCompact .startPanel .templateGrid, .isCompact ~ .dialog .templateGrid { grid-template-columns: repeat(3, 1fr); }
.isCompact .statistic:nth-child(n+2):nth-child(-n+3) { display: none; }
@media (max-width: 560px) {
	.templateDetail, .animationName, .startButtons > span { display: none; }
	.modeButton { padding: 0 9px; }
	.documentTitle { justify-content: flex-start; }
	.dirtyMark { display: none; }
	.toolGroup.snap .numberField { width: 42px; }
	.animationBar { flex-wrap: wrap; height: auto; padding: 6px 8px; gap: 4px 6px; }
	.animationBar .selectField { flex: 1; width: auto; }
	.timeTrack { order: 5; flex: 1 1 60%; }
	.timeText { order: 6; }
	.animationBar .numberField { width: 70px; }
	.dialog .templateGrid, .dialog .shortcutBody { grid-template-columns: 1fr 1fr; gap: 10px; }
	.dialog .shortcutBody { grid-template-columns: 1fr; }
	.app:has(.animationBar:not([hidden])) .toastList { bottom: 96px; }
}
@media (pointer: coarse) {
	:root { --row: 40px; }
	.button, .toolRow .button { min-width: 40px; height: 40px; }
	.button.small { height: 38px; }
	.toolRow { height: 50px; } .menuRow { height: 48px; } .panelHeader { height: 48px; }
	.modeButton { height: 36px; } .tab { height: 38px; }
	.searchField, .nameInput { height: 38px; }
	.viewBar .selectField, .viewBar .button { height: 40px; }
	.row { min-height: 44px; }
	.row .numberField, .row .selectField, .row .colorField, .row .fileField, .animationBar .selectField, .animationBar .numberField, .snapGroup .numberField { height: 38px; }
	.row .resetButton { width: 32px; min-width: 32px; height: 38px; }
	.toggleField { width: 46px; height: 26px; border-radius: 13px; } .toggleKnob { width: 22px; height: 22px; }
	.toggleField[aria-checked=true] .toggleKnob { transform: translateX(20px); }
	.treeButton { width: 38px; height: 38px; opacity: 1; } .treeFold { width: 26px; }
	.sectionHeader { height: 44px; } .menuItem { min-height: 42px; }
	.animationBar { height: 56px; } .timeTrack { height: 40px; } .timeTrack::before, .timeFill { top: 18px; }
	.assetGrid { grid-template-columns: repeat(auto-fill, minmax(96px, 1fr)); }
	input { font-size: 16px; }
}
@media (max-width: 560px) and (pointer: coarse) { .animationBar { height: auto; } }
@media (prefers-reduced-motion: reduce) { * { transition: none !important; } }
`;


//==============================================================================
// 모양 걸기.
//==============================================================================
export function applyViewerStyle() {
	const styleElement = System.document.createElement("style");
	styleElement.textContent = STYLE_TEXT;
	System.document.head.appendChild(styleElement);
}
