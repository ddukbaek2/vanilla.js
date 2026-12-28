//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { closePopup, createButton, createElement, readShortcutText } from "./viewercontrols.js";
import { readViewerText } from "./viewertext.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
const TOAST_MILLISECONDS = 5200;
const SHORTCUT_GROUP_LIST = [
	{ textName: "shortcutTools", rowList: [["Q", "tool.look"], ["W", "tool.move"], ["E", "tool.rotate"], ["R", "tool.scale"], ["X", "toggleLocal"], ["V", "shortcutVertex"], ["Ctrl", "shortcutSnap"], ["Alt", "shortcutDuplicateDrag"], ["Shift", "shortcutAddSelection"]] },
	{ textName: "shortcutEdit", rowList: [["Ctrl+Z", "undo"], ["Ctrl+Shift+Z", "redo"], ["Ctrl+D", "duplicate"], ["Ctrl+Shift+D", "repeatDuplicate"], ["Delete", "delete"], ["Ctrl+A", "selectAll"], ["F2", "rename"], ["Ctrl+G", "group"], ["Ctrl+Shift+G", "ungroup"], ["End", "dropToFloor"], ["H", "toggleVisible"]] },
	{ textName: "shortcutView", rowList: [["shortcutLeftDrag", "shortcutSelect"], ["shortcutAltDrag", "shortcutOrbit"], ["shortcutRightDrag", "shortcutFly"], ["shortcutMiddleDrag", "shortcutPan"], ["shortcutWheel", "shortcutZoom"], ["F", "frameSelection"], ["Home", "frameAll"], ["G", "toggleGrid"], ["Tab", "toggleViewMode"], ["Space", "togglePlaying"]] },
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
export function askUnsaved(sceneName) {
	return openDialog({
		title: readViewerText("unsavedTitle"), className: "narrow", body: createElement("p", "dialogText", { text: readViewerText("unsavedText", [sceneName]) }),
		buttonList: [{ text: readViewerText("cancel"), value: null }, { text: readViewerText("discard"), value: "discard", isDangerous: true }, { text: readViewerText("save"), value: "save", isPrimary: true }],
	}).promise;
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
	return keyText.startsWith("shortcut") ? [readViewerText(keyText)] : keyText.split("+").map((name) => readShortcutText(name === "Ctrl" || name === "Shift" || name === "Alt" ? name + "+" : name).replace(/\+$/, ""));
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
