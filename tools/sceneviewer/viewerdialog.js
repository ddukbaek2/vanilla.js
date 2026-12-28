//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { TERRAIN_RESOLUTION_LIST, TERRAIN_SIZE_RANGE } from "./terrainassets.js";
import { closePopup, createButton, createElement, NumberField, readShortcutText, SelectField, ToggleField } from "./viewercontrols.js";
import { hasViewerText, readViewerText } from "./viewertext.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
const TOAST_MILLISECONDS = 5200;
const OVERWRITE_LINE_LIMIT = 8;
const SHORTCUT_GROUP_LIST = [
	{ textName: "shortcutTools", rowList: [["Q", "tool.look"], ["W", "tool.move"], ["E", "tool.rotate"], ["R", "tool.scale"], ["B", "tool.terrain"], ["P", "tool.foliage"], ["X", "toggleLocal"], ["V", "shortcutVertex"], ["Ctrl", "shortcutSnap"], ["Alt", "shortcutDuplicateDrag"], ["Shift", "shortcutAddSelection"]] },
	{ textName: "shortcutEdit", rowList: [["Ctrl+Z", "undo"], ["Ctrl+Shift+Z", "redo"], ["Ctrl+D", "duplicate"], ["Ctrl+Shift+D", "repeatDuplicate"], ["Delete", "delete"], ["Ctrl+A", "selectAll"], ["F2", "rename"], ["Ctrl+G", "group"], ["Ctrl+Shift+G", "ungroup"], ["End", "dropToFloor"], ["H", "toggleVisible"]] },
	{ textName: "shortcutView", rowList: [["shortcutLeftDrag", "shortcutSelect"], ["shortcutAltDrag", "shortcutOrbit"], ["shortcutRightDrag", "shortcutFly"], ["shortcutMiddleDrag", "shortcutPan"], ["shortcutWheel", "shortcutZoom"], ["F", "frameSelection"], ["Home", "frameAll"], ["G", "toggleGrid"], ["C", "toggleColliders"], ["N", "toggleNavigation"], ["T", "walk"], ["Tab", "toggleViewMode"], ["Space", "togglePlaying"]] },
	{ textName: "shortcutTerrain", rowList: [["1 2 3 4 5", "shortcutBrush"], ["[ ]", "brushRadius"], ["- =", "brushStrength"], [", .", "brushFalloff"], ["shortcutShiftDrag", "shortcutLower"], ["shortcutShiftClick", "shortcutPickHeight"]] },
	{ textName: "shortcutFoliage", rowList: [["1 2 3 4", "shortcutFoliageBrush"], ["[ ]", "brushRadius"], ["- =", "foliageStrength"], [", .", "brushFalloff"], ["shortcutShiftDrag", "shortcutFoliageErase"], ["shortcutShiftClick", "shortcutFoliageAdd"], ["Delete", "shortcutFoliageDelete"]] },
	{ textName: "file", rowList: [["Alt+N", "newScene"], ["Ctrl+O", "openFiles"], ["Ctrl+S", "save"], ["Ctrl+Shift+S", "saveAs"], ["?", "shortcuts"]] },
];


//==============================================================================
// 전역 함수 목록.
//==============================================================================
//==============================================================================
// 가운데 뜨는 창. (Esc 나 바깥을 누르면 null)
//==============================================================================
/**
 * @param { object } options - { title, body (요소), buttonList ([{ text, value, isPrimary, isDangerous }]), className }.
 * @returns { { element: HTMLElement, promise: Promise<any>, close: Function } } 창과 고른 값.
 */
export function openDialog(options) {
	closePopup();
	const previousElement = System.document.activeElement;
	let resolvePromise = null;
	const promise = new System.Promise((resolve) => {
		resolvePromise = resolve;
	});
	const dialog = createElement("dialog", "dialog " + (options.className !== undefined ? options.className : ""), { "aria-label": options.title });
	const close = (value) => {
		if (dialog.isConnected) {
			dialog.close();
			dialog.remove();
			if (previousElement instanceof System.HTMLElement && previousElement.isConnected) {
				previousElement.focus({ preventScroll: true });
			}
			resolvePromise(value);
		}
	};
	const header = createElement("header", "dialogHeader", {}, [createElement("h2", "", { text: options.title }), createButton({ icon: "close", title: readViewerText("close"), click: () => close(null) })]);
	dialog.append(header, options.body);
	if (options.buttonList !== undefined) {
		dialog.appendChild(createElement("footer", "dialogButtons", {}, options.buttonList.map((button) => createButton({ text: button.text, className: button.isPrimary === true ? "primary" : (button.isDangerous === true ? "danger" : ""), click: () => close(button.value) }))));
	}
	dialog.addEventListener("cancel", (cancelEvent) => {
		cancelEvent.preventDefault();
		close(null);
	});
	dialog.addEventListener("pointerdown", (pointerEvent) => {
		if (pointerEvent.target === dialog) {
			const rect = dialog.getBoundingClientRect();
			const isInside = pointerEvent.clientX >= rect.left && pointerEvent.clientX <= rect.right && pointerEvent.clientY >= rect.top && pointerEvent.clientY <= rect.bottom;
			if (!isInside) {
				close(null);
			}
		}
	});
	dialog.addEventListener("keydown", (keyboardEvent) => keyboardEvent.stopPropagation());
	System.document.body.appendChild(dialog);
	dialog.showModal();
	return { element: dialog, promise: promise, close: close };
}

//==============================================================================
// 저장하지 않은 고치기를 어떻게 할지. ("save", "discard", null)
//==============================================================================
export function askUnsaved(sceneName, textName = "unsavedText") {
	return openDialog({
		title: readViewerText("unsavedTitle"), className: "narrow", body: createElement("p", "dialogText", { text: readViewerText(textName, [sceneName]) }),
		buttonList: [{ text: readViewerText("cancel"), value: null }, { text: readViewerText("discard"), value: "discard", isDangerous: true }, { text: readViewerText("save"), value: "save", isPrimary: true }],
	}).promise;
}

//==============================================================================
// 폴더에 있던 다른 파일을 덮을지. ("overwrite", "other", null)
//==============================================================================
/**
 * @param { string } folderName - 고른 폴더의 이름.
 * @param { Array<string> } pathList - 덮게 되는 파일.
 * @returns { Promise<string | null> } 고른 것.
 */
export function askOverwrite(folderName, pathList) {
	const lineList = pathList.slice(0, OVERWRITE_LINE_LIMIT).map((path) => createElement("li", "", { text: path }));
	if (pathList.length > OVERWRITE_LINE_LIMIT) {
		lineList.push(createElement("li", "", { text: readViewerText("overwriteMore", [pathList.length - OVERWRITE_LINE_LIMIT]) }));
	}
	return openDialog({
		title: readViewerText("overwriteTitle"), className: "narrow", body: createElement("div", "dialogText overwriteBody", {}, [createElement("p", "", { text: readViewerText("overwriteText", [folderName]) }), createElement("ul", "", {}, lineList)]),
		buttonList: [{ text: readViewerText("cancel"), value: null }, { text: readViewerText("overwrite"), value: "overwrite", isDangerous: true }, { text: readViewerText("chooseOtherFolder"), value: "other", isPrimary: true }],
	}).promise;
}

//==============================================================================
// 새 지형의 크기와 해상도 묻기. (그만두면 null)
//==============================================================================
/**
 * @param { Function } readIsHidden - (가장 긴 변) => 그 크기의 지형을 씬의 바닥이나 포그가 가리는지.
 * @returns { Promise<object | null> } { width (미터), depth (미터), resolution (한 변의 점 수), isSceneFitted (바닥과 포그를 지형에 맞출지) }.
 */
export async function askTerrain(readIsHidden) {
	const settings = { width: 200, depth: 200, resolution: 257, isSceneFitted: true };
	const guide = createElement("p", "dialogGuide");
	const format = (value) => System.Math.round(value).toLocaleString("en");
	const refresh = () => {
		const cellCount = settings.resolution - 1;
		const byteCount = settings.resolution * settings.resolution * 4 + cellCount * cellCount * 4;
		const isHidden = readIsHidden(System.Math.max(settings.width, settings.depth));
		fitRow.hidden = !isHidden;
		fitGuide.hidden = !isHidden;
		guide.textContent = readViewerText("terrainGuide", [System.String(System.Number((System.Math.max(settings.width, settings.depth) / cellCount).toPrecision(2))), format(cellCount * cellCount * 2), (byteCount / 1024 / 1024).toFixed(1)]);
	};
	const fitField = new ToggleField({
		label: readViewerText("fitSceneToTerrain"),
		change: (isOn) => {
			settings.isSceneFitted = isOn;
			fitField.setValue(isOn);
		},
	});
	fitField.setValue(settings.isSceneFitted);
	const createRow = (textName, field) => createElement("div", "row", { "data-row": textName }, [createElement("span", "rowLabel", { text: readViewerText(textName) }), createElement("div", "rowField", {}, [field.getElement()])]);
	const createSizeRow = (textName, name) => {
		const field = new NumberField({
			label: readViewerText(textName), step: 1, digitCount: 1, unit: "m", minimum: TERRAIN_SIZE_RANGE[0], isLimited: true,
			input: (value) => {
				settings[name] = System.Math.min(System.Math.max(value, TERRAIN_SIZE_RANGE[0]), TERRAIN_SIZE_RANGE[1]);
				refresh();
			},
			commit: () => field.setValue(settings[name]),
		});
		field.setValue(settings[name]);
		return createRow(textName, field);
	};
	const resolutionField = new SelectField({
		label: readViewerText("terrainResolution"), readItems: () => TERRAIN_RESOLUTION_LIST.map((resolution) => ({ value: resolution, text: `${resolution} x ${resolution}` })),
		change: (value) => {
			settings.resolution = value;
			resolutionField.setValue(value);
			refresh();
		},
	});
	resolutionField.setValue(settings.resolution);
	const fitRow = createRow("fitSceneToTerrain", fitField);
	const fitGuide = createElement("p", "dialogGuide", { text: readViewerText("terrainFitGuide") });
	refresh();
	const body = createElement("div", "dialogBody terrainBody", {}, [createSizeRow("terrainWidth", "width"), createSizeRow("terrainDepth", "depth"), createRow("terrainResolution", resolutionField), guide, fitRow, fitGuide]);
	const dialog = openDialog({
		title: readViewerText("createTerrainTitle"), className: "narrow", body: body,
		buttonList: [{ text: readViewerText("cancel"), value: null }, { text: readViewerText("create"), value: true, isPrimary: true }],
	});
	dialog.element.querySelector(".primary").focus(); // Enter 로 바로 만든다.
	return await dialog.promise === true ? settings : null;
}

//==============================================================================
// 시작 틀을 고르는 카드들.
//==============================================================================
/**
 * @param { Array<object> } templateList - { id, text, detail, picture }.
 * @param { Function } choose - 고르면 번호표로 부른다.
 * @returns { HTMLElement } 카드들.
 */
export function createTemplateGrid(templateList, choose) {
	return createElement("div", "templateGrid", {}, templateList.map((template) => createElement("button", "templateCard", { type: "button", "data-template": template.id, onclick: () => choose(template.id) }, [
		createElement("img", "", { src: template.picture, alt: "", width: "240", height: "135", draggable: "false" }), createElement("span", "templateName", { text: template.text }), createElement("span", "templateDetail", { text: template.detail }),
	])));
}

export function chooseTemplate(templateList) {
	const holder = { dialog: null };
	const body = createElement("div", "dialogBody", {}, [createTemplateGrid(templateList, (id) => holder.dialog.close(id))]);
	holder.dialog = openDialog({ title: readViewerText("newScene"), body: body, className: "wide" });
	return holder.dialog.promise;
}

//==============================================================================
// 단축키 목록.
//==============================================================================
export function openShortcuts() {
	const body = createElement("div", "dialogBody shortcutBody", {}, SHORTCUT_GROUP_LIST.map((group) => createElement("section", "", {}, [
		createElement("h3", "", { text: readViewerText(group.textName) }),
		createElement("dl", "", {}, group.rowList.flatMap(([keyText, textName]) => [createElement("dt", "", {}, readKeyNameList(keyText).map((name) => createElement("kbd", "", { text: name }))), createElement("dd", "", { text: readViewerText(textName) })])),
	])));
	return openDialog({ title: readViewerText("shortcuts"), body: body, className: "wide" }).promise;
}

function readKeyNameList(keyText) {
	if (hasViewerText(keyText)) {
		return [readViewerText(keyText)];
	}
	if (keyText.includes(" ")) {
		return keyText.split(" "); // 짝을 이루는 단추들.
	}
	return keyText.split("+").map((name) => readShortcutText(name === "Ctrl" || name === "Shift" || name === "Alt" ? name + "+" : name).replace(/\+$/, ""));
}

//==============================================================================
// 잠깐 뜨는 알림.
//==============================================================================
/**
 * @param { HTMLElement } parent - 띄울 자리.
 * @param { string } text - 글.
 * @param { object } [options] - { isError, action ({ text, click }) }.
 */
export function showToast(parent, text, options = {}) {
	for (const element of parent.querySelectorAll(".toast")) {
		if (element.getAttribute("data-text") === text || (options.key !== undefined && element.getAttribute("data-key") === options.key)) {
			element.remove();
		}
	}
	const toast = createElement("div", "toast" + (options.isError === true ? " isError" : ""), { role: options.isError === true ? "alert" : "status", "data-text": text, "data-key": options.key !== undefined ? options.key : "" }, [createElement("span", "", { text: text })]);
	if (options.action !== undefined) {
		toast.appendChild(createButton({ text: options.action.text, className: "small", click: () => {
			toast.remove();
			options.action.click();
		} }));
	}
	toast.appendChild(createButton({ icon: "close", title: readViewerText("close"), click: () => toast.remove() }));
	parent.appendChild(toast);
	if (options.isError !== true) {
		System.setTimeout(() => toast.remove(), TOAST_MILLISECONDS);
	}
	while (parent.childElementCount > 3) {
		parent.firstChild.remove();
	}
}
