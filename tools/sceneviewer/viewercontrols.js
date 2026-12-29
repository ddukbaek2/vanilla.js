//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { createIcon } from "./viewericon.js";
import { clampValue, roundValue } from "./scenemath.js";
import { readViewerText } from "./viewertext.js";


//==============================================================================
// 씬 에디터의 조작 부품. (숫자 칸, 색 칸, 고르는 칸, 켜고 끄는 칸, 차림표)
// - 값이 이어 바뀌는 칸은 input(값)을 여러 번, 손을 떼면 commit() 을 한 번 부른다. (되돌리기 한 칸)
//==============================================================================


//==============================================================================
// 전역 상수 목록.
//==============================================================================
const DRAG_START_DISTANCE = 3;
let popupElement = null; // 떠 있는 판. (한 번에 하나)
let popupCloseEvent = null;


//==============================================================================
// 전역 함수 목록.
//==============================================================================
//==============================================================================
// 요소 만들기.
//==============================================================================
/**
 * @param { string } tagName - 태그.
 * @param { string } className - 클래스.
 * @param { object } [attributes] - 속성. (text 는 글, on 으로 시작하면 듣기)
 * @param { Array<Node | string> } [childList] - 안에 넣을 것.
 * @returns { HTMLElement } 요소.
 */
export function createElement(tagName, className, attributes = {}, childList = []) {
	const element = System.document.createElement(tagName);
	if (className !== "") {
		element.className = className;
	}
	for (const name of System.Object.keys(attributes)) {
		const value = attributes[name];
		if (value === undefined || value === null || value === false) {
			continue;
		}
		if (name === "text") {
			element.textContent = value;
		}
		else if (name.startsWith("on")) {
			element.addEventListener(name.slice(2), value);
		}
		else {
			element.setAttribute(name, value === true ? "" : value);
		}
	}
	element.append(...childList.filter((child) => child !== null));
	return element;
}

//==============================================================================
// 단추. (아이콘만이면 이름을 말풍선과 읽는 이름으로)
//==============================================================================
/**
 * @param { object } options - { icon, text, title, className, click, isPressed }.
 * @returns { HTMLButtonElement } 단추.
 */
export function createButton(options) {
	const button = createElement("button", "button " + (options.className !== undefined ? options.className : ""), { type: "button", title: options.title, "aria-label": options.text === undefined ? options.title : undefined, onclick: options.click });
	if (options.icon !== undefined) {
		button.appendChild(createIcon(options.icon));
	}
	if (options.text !== undefined) {
		button.appendChild(createElement("span", "", { text: options.text }));
	}
	if (options.isPressed !== undefined) {
		setPressed(button, options.isPressed);
	}
	return button;
}

export function setPressed(button, isPressed) {
	button.setAttribute("aria-pressed", String(isPressed));
}

//==============================================================================
// 떠 있는 판 닫기와 띄우기.
//==============================================================================
export function closePopup() {
	if (popupElement !== null) {
		const closeEvent = popupCloseEvent;
		popupElement.remove();
		popupElement = null;
		popupCloseEvent = null;
		if (closeEvent !== null) {
			closeEvent();
		}
	}
}

export function isPopupOpen() {
	return popupElement !== null;
}

/**
 * @param { HTMLElement } element - 띄울 것.
 * @param { { left: number, top: number, right: number, bottom: number } } anchor - 붙을 자리. (창의 점)
 * @param { string } side - "below" 나 "beside".
 * @param { Function | null } [closeEvent] - 닫힐 때.
 */
export function openPopup(element, anchor, side, closeEvent = null) {
	closePopup();
	popupElement = createElement("div", "popup", {}, [element]);
	popupCloseEvent = closeEvent;
	System.document.body.appendChild(popupElement);
	const [width, height] = [popupElement.offsetWidth, popupElement.offsetHeight];
	let left = side === "beside" ? anchor.left - width - 6 : anchor.left;
	let top = side === "beside" ? anchor.top - 8 : anchor.bottom + 4;
	if (side === "beside" && left < 8) {
		left = anchor.left;
		top = anchor.bottom + 4;
	}
	if (top + height > System.innerHeight - 8 && side !== "beside" && anchor.top - height - 4 > 8) {
		top = anchor.top - height - 4;
	}
	popupElement.style.left = clampValue(left, 8, System.Math.max(8, System.innerWidth - width - 8)) + "px";
	popupElement.style.top = clampValue(top, 8, System.Math.max(8, System.innerHeight - height - 8)) + "px";
}

System.addEventListener("pointerdown", (pointerEvent) => {
	if (popupElement !== null && !popupElement.contains(pointerEvent.target) && !(pointerEvent.target instanceof System.Element && pointerEvent.target.closest("[data-popup-owner]") !== null)) {
		closePopup();
	}
}, true);
System.addEventListener("keydown", (keyboardEvent) => {
	if (popupElement !== null && keyboardEvent.key === "Escape") {
		keyboardEvent.preventDefault();
		keyboardEvent.stopImmediatePropagation();
		closePopup();
	}
}, true);
System.addEventListener("resize", closePopup);

//==============================================================================
// 차림표 띄우기. (메뉴, 오른쪽 누르기, 고르는 칸)
//==============================================================================
/**
 * @param { Array<object | null> } itemList - { text, icon, shortcut, isChecked, isDisabled, isDangerous, click }. (null 은 가르는 줄)
 * @param { object } anchor - 붙을 자리.
 * @param { object } [options] - { minimumWidth, closed }.
 */
export function openMenu(itemList, anchor, options = {}) {
	const hasMark = itemList.some((item) => item !== null && (item.isChecked !== undefined || item.icon !== undefined));
	const menuElement = createElement("div", "menu", { role: "menu", tabindex: "-1" });
	if (options.minimumWidth !== undefined) {
		menuElement.style.minWidth = options.minimumWidth + "px";
	}
	for (const item of itemList) {
		if (item === null) {
			menuElement.appendChild(createElement("div", "menuLine"));
			continue;
		}
		const row = createElement("button", "menuItem" + (item.isDangerous === true ? " isDangerous" : ""), { type: "button", role: item.isChecked !== undefined ? "menuitemcheckbox" : "menuitem", "aria-checked": item.isChecked !== undefined ? String(item.isChecked) : undefined, disabled: item.isDisabled === true });
		if (hasMark) {
			row.appendChild(createElement("span", "menuMark", {}, [item.isChecked === true ? createIcon("check", 14) : (item.icon !== undefined ? createIcon(item.icon, 14) : null)]));
		}
		row.appendChild(createElement("span", "menuText", { text: item.text }));
		if (item.shortcut !== undefined) {
			row.appendChild(createElement("span", "menuShortcut", { text: readShortcutText(item.shortcut) }));
		}
		row.addEventListener("click", () => {
			closePopup();
			item.click();
		});
		row.addEventListener("pointerenter", () => row.focus());
		menuElement.appendChild(row);
	}
	menuElement.addEventListener("keydown", (keyboardEvent) => {
		const rowList = System.Array.from(menuElement.querySelectorAll(".menuItem:not(:disabled)"));
		const index = rowList.indexOf(System.document.activeElement);
		if (keyboardEvent.key === "ArrowDown" || keyboardEvent.key === "ArrowUp") {
			keyboardEvent.preventDefault();
			const step = keyboardEvent.key === "ArrowDown" ? 1 : -1;
			rowList[(index + step + rowList.length) % rowList.length].focus();
		}
		if (!keyboardEvent.ctrlKey && !keyboardEvent.metaKey) { // 저장과 열기는 칸에 적는 중에도 듣는다.
			keyboardEvent.stopPropagation();
		}
	});
	openPopup(menuElement, anchor, "below", options.closed !== undefined ? options.closed : null);
	const checkedRow = menuElement.querySelector("[aria-checked=true]");
	(checkedRow !== null && options.isFocused === true ? checkedRow : menuElement).focus({ preventScroll: false });
}

//==============================================================================
// 단축키의 글. (맥은 기호로)
//==============================================================================
const isApple = /Mac|iPhone|iPad/.test(System.navigator.platform);
export function readShortcutText(shortcut) {
	return isApple ? shortcut.replace("Ctrl+", "\u2318").replace("Shift+", "\u21E7").replace("Alt+", "\u2325").replace("Delete", "\u232B") : shortcut;
}


//==============================================================================
// 숫자 칸. (끌어서 바꾸고, 누르면 적는다, 범위가 있으면 차오르는 막대로 보인다)
//==============================================================================
export class NumberField {
	/** @private @type { object } */ #options;
	/** @private @type { HTMLInputElement } */ #input;
	/** @private @type { HTMLElement } */ #element;
	/** @private @type { number | null } */ #value; // 섞였으면 null.
	/** @private @type { boolean } */ #isDragging;
	/** @private @type { string } */ #shownText;

	/**
	 * @param { object } options - { minimum, maximum (막대의 범위), isLimited (적는 값도 범위 안으로), step, digitCount, unit, mark (앞에 붙는 X, Y, Z), axis, label, input, commit }.
	 */
	constructor(options) {
		this.#options = { step: 0.01, ...options };
		if (this.#options.digitCount === undefined) {
			this.#options.digitCount = System.Math.max(0, System.Math.ceil(-System.Math.log10(this.#options.step)));
		}
		this.#value = undefined; // 아직 안 받음. (null 은 섞임)
		this.#isDragging = false;
		this.#shownText = "";
		this.#input = createElement("input", "numberInput", { type: "text", inputmode: "decimal", spellcheck: "false", autocomplete: "off", "aria-label": options.label, role: "spinbutton" });
		this.#element = createElement("div", "numberField" + (options.axis !== undefined ? " axis" + options.axis : ""), {}, [options.mark !== undefined ? createElement("span", "numberMark", { text: options.mark }) : null, this.#input, options.unit !== undefined ? createElement("span", "numberUnit", { text: options.unit }) : null]);
		if (this.#hasRange()) {
			this.#element.classList.add("hasRange");
		}
		this.#listen();
	}

	getElement() {
		return this.#element;
	}

	getInput() {
		return this.#input;
	}

	#hasRange() {
		return this.#options.minimum !== undefined && this.#options.maximum !== undefined;
	}

	#listen() {
		const input = this.#input;
		let press = null;
		this.#element.addEventListener("pointerdown", (pointerEvent) => {
			if (pointerEvent.button !== 0 || System.document.activeElement === input) {
				return;
			}
			pointerEvent.preventDefault();
			press = { pointerId: pointerEvent.pointerId, startX: pointerEvent.clientX, lastX: pointerEvent.clientX, value: this.#value !== null ? this.#value : 0 };
			this.#element.setPointerCapture(pointerEvent.pointerId);
		});
		this.#element.addEventListener("pointermove", (pointerEvent) => {
			if (press === null || pointerEvent.pointerId !== press.pointerId) {
				return;
			}
			if (!this.#isDragging && System.Math.abs(pointerEvent.clientX - press.startX) < DRAG_START_DISTANCE) {
				return;
			}
			this.#isDragging = true;
			this.#element.classList.add("isDragging");
			const { minimum, maximum, step } = this.#options;
			const fineness = pointerEvent.shiftKey ? 0.1 : (pointerEvent.ctrlKey || pointerEvent.metaKey ? 10 : 1);
			const unitsPerPixel = this.#hasRange() ? (maximum - minimum) / System.Math.max(60, this.#element.clientWidth) : step;
			press.value += (pointerEvent.clientX - press.lastX) * unitsPerPixel * fineness;
			press.lastX = pointerEvent.clientX;
			if (this.#hasRange()) {
				press.value = clampValue(press.value, minimum, maximum);
			}
			this.#send(press.value);
		});
		const finish = (pointerEvent) => {
			if (press === null || pointerEvent.pointerId !== press.pointerId) {
				return;
			}
			press = null;
			if (this.#isDragging) {
				this.#isDragging = false;
				this.#element.classList.remove("isDragging");
				this.#options.commit();
			}
			else if (pointerEvent.type === "pointerup") {
				input.focus();
				input.select();
			}
		};
		this.#element.addEventListener("pointerup", finish);
		this.#element.addEventListener("pointercancel", finish);
		input.addEventListener("focus", () => {
			this.#element.classList.add("isEditing");
			input.select();
		});
		input.addEventListener("blur", () => {
			this.#element.classList.remove("isEditing");
			this.#writeText();
			this.#show();
		});
		input.addEventListener("keydown", (keyboardEvent) => {
			if (!keyboardEvent.ctrlKey && !keyboardEvent.metaKey) { // 저장과 열기는 칸에 적는 중에도 듣는다.
				keyboardEvent.stopPropagation();
			}
			if (keyboardEvent.key === "Enter") {
				input.blur(); // 적고 나온다. (다음에 누르는 단축키를 칸이 먹지 않게)
			}
			else if (keyboardEvent.key === "Escape") {
				this.#show();
				input.blur();
			}
			else if (keyboardEvent.key === "ArrowUp" || keyboardEvent.key === "ArrowDown") {
				keyboardEvent.preventDefault();
				this.#writeText();
				const amount = (keyboardEvent.key === "ArrowUp" ? 1 : -1) * this.#options.step * (keyboardEvent.shiftKey ? 10 : 1);
				this.#send((this.#value !== null ? this.#value : 0) + amount);
				this.#options.commit();
				this.#show();
			}
		});
	}

	//==============================================================================
	// 적은 글을 값으로. (더하기, 빼기, 곱하기, 나누기도 받는다)
	//==============================================================================
	#writeText() {
		const text = this.#input.value.replace(/,/g, "").trim();
		if (text === "" || text === this.#shownText) { // 보인 글 그대로면 고친 것이 아니다. (자리 수를 줄여 보인 값을 지킨다)
			return;
		}
		const value = readExpression(text);
		if (value === null) {
			return;
		}
		this.#send(value);
		this.#options.commit();
	}

	#send(value) {
		const { minimum, maximum, isLimited, digitCount } = this.#options;
		const limited = isLimited === true && this.#hasRange() ? clampValue(value, minimum, maximum) : value;
		this.#value = roundValue(limited, digitCount);
		this.#show();
		this.#options.input(this.#value);
	}

	/**
	 * @param { number | null } value - 보일 값. (섞였으면 null)
	 */
	setValue(value) {
		if (this.#isDragging || value === this.#value) {
			return;
		}
		this.#value = value;
		if (System.document.activeElement !== this.#input) {
			this.#show();
		}
	}

	#readText() {
		return this.#value === null ? "" : System.String(roundValue(this.#value, this.#options.digitCount));
	}

	#show() {
		const { minimum, maximum, digitCount } = this.#options;
		this.#input.placeholder = this.#value === null ? readViewerText("mixed") : "";
		this.#input.value = this.#value === null ? "" : (this.#hasRange() ? this.#value.toFixed(System.Math.min(digitCount, 2)) : this.#readText());
		this.#shownText = this.#input.value;
		if (this.#value !== null) {
			this.#input.setAttribute("aria-valuenow", this.#readText());
		}
		if (this.#hasRange()) {
			const ratio = this.#value === null ? 0 : clampValue((this.#value - minimum) / (maximum - minimum), 0, 1);
			this.#element.style.setProperty("--fill", (ratio * 100).toFixed(2) + "%");
		}
	}
}

//==============================================================================
// 숫자와 사칙만 든 글의 값. (아니면 null)
//==============================================================================
function readExpression(text) {
	const tokenList = text.match(/(\d+\.?\d*(e[-+]?\d+)?|\.\d+|[-+*/()])/gi);
	if (tokenList === null || tokenList.join("") !== text.replace(/\s/g, "")) {
		return null;
	}
	let index = 0;
	const readFactor = () => {
		const token = tokenList[index];
		index += 1;
		if (token === "-") {
			return -readFactor();
		}
		if (token === "+") {
			return readFactor();
		}
		if (token === "(") {
			const value = readSum();
			index += 1;
			return value;
		}
		return System.Number(token);
	};
	const readProduct = () => {
		let value = readFactor();
		while (tokenList[index] === "*" || tokenList[index] === "/") {
			const isProduct = tokenList[index] === "*";
			index += 1;
			value = isProduct ? value * readFactor() : value / readFactor();
		}
		return value;
	};
	const readSum = () => {
		let value = readProduct();
		while (tokenList[index] === "+" || tokenList[index] === "-") {
			const isSum = tokenList[index] === "+";
			index += 1;
			value = isSum ? value + readProduct() : value - readProduct();
		}
		return value;
	};
	const value = readSum();
	return index === tokenList.length && System.Number.isFinite(value) ? value : null;
}


//==============================================================================
// 켜고 끄는 칸.
//==============================================================================
export class ToggleField {
	/** @private @type { HTMLButtonElement } */ #element;
	/** @private @type { boolean | null } */ #value;

	/**
	 * @param { object } options - { label, change }.
	 */
	constructor(options) {
		this.#value = false;
		this.#element = createElement("button", "toggleField", { type: "button", role: "switch", "aria-label": options.label, onclick: () => options.change(this.#value !== true) }, [createElement("span", "toggleKnob")]);
	}

	getElement() {
		return this.#element;
	}

	setValue(value) {
		this.#value = value;
		this.#element.setAttribute("aria-checked", value === null ? "mixed" : String(value));
	}
}


//==============================================================================
// 여럿 가운데 고르는 칸.
//==============================================================================
export class SelectField {
	/** @private @type { object } */ #options;
	/** @private @type { HTMLButtonElement } */ #element;
	/** @private @type { HTMLElement } */ #textElement;
	/** @private @type { any } */ #value;

	/**
	 * @param { object } options - { label, readItems () => [{ value, text }], change }.
	 */
	constructor(options) {
		this.#options = options;
		this.#value = undefined;
		this.#textElement = createElement("span", "selectText");
		this.#element = createElement("button", "selectField", { type: "button", "aria-haspopup": "listbox", "aria-label": options.label, "data-popup-owner": true, onclick: () => this.#open() }, [this.#textElement, createIcon("chevronDown", 14)]);
	}

	getElement() {
		return this.#element;
	}

	#open() {
		if (isPopupOpen()) {
			closePopup();
			return;
		}
		const rect = this.#element.getBoundingClientRect();
		openMenu(this.#options.readItems().map((item) => ({ text: item.text, isChecked: item.value === this.#value, click: () => this.#options.change(item.value) })), rect, { minimumWidth: rect.width, isFocused: true });
	}

	setValue(value) {
		this.#value = value;
		const item = value === null ? undefined : this.#options.readItems().find((entry) => entry.value === value);
		const text = value === null ? readViewerText("mixed") : (item !== undefined ? item.text : String(value === undefined ? "" : value));
		if (this.#textElement.textContent !== text) {
			this.#textElement.textContent = text;
		}
	}
}


//==============================================================================
// 색 칸. (문서의 선형 색을 화면 색으로 보이고 고른다)
//==============================================================================
export class ColorField {
	/** @private @type { object } */ #options;
	/** @private @type { HTMLButtonElement } */ #element;
	/** @private @type { HTMLElement } */ #swatchElement;
	/** @private @type { HTMLElement } */ #textElement;
	/** @private @type { Array<number> | null } */ #color; // 선형. (섞였으면 null)
	/** @private @type { Function | null } */ #refreshPicker;

	/**
	 * @param { object } options - { label, input, commit }.
	 */
	constructor(options) {
		this.#options = options;
		this.#color = [1, 1, 1];
		this.#refreshPicker = null;
		this.#swatchElement = createElement("span", "colorSwatch");
		this.#textElement = createElement("span", "colorText");
		this.#element = createElement("button", "colorField", { type: "button", "aria-label": options.label, "data-popup-owner": true, onclick: () => this.#open() }, [this.#swatchElement, this.#textElement]);
	}

	getElement() {
		return this.#element;
	}

	setValue(color) {
		this.#color = color;
		const hexText = color !== null ? composeHexText(color) : "";
		this.#swatchElement.style.background = color !== null ? hexText : "repeating-linear-gradient(45deg,#555 0 4px,#333 4px 8px)";
		this.#textElement.textContent = color !== null ? hexText.slice(1).toUpperCase() : readViewerText("mixed");
		if (this.#refreshPicker !== null) {
			this.#refreshPicker();
		}
	}

	//==============================================================================
	// 고르는 판. (빛깔 막대와 채도, 밝기 네모, 16 진수)
	//==============================================================================
	#open() {
		if (isPopupOpen()) {
			closePopup();
			return;
		}
		let [hue, saturation, brightness] = convertHexToHsv(composeHexText(this.#color !== null ? this.#color : [1, 1, 1]));
		let isPicking = false;
		const squareKnob = createElement("span", "pickerKnob");
		const square = createElement("div", "pickerSquare", { tabindex: "0", role: "slider", "aria-label": readViewerText("pickerSquare") }, [squareKnob]);
		const hueKnob = createElement("span", "pickerKnob");
		const hueBar = createElement("div", "pickerHue", { tabindex: "0", role: "slider", "aria-label": readViewerText("pickerHue") }, [hueKnob]);
		const hexInput = createElement("input", "pickerHex", { type: "text", spellcheck: "false", maxlength: "7", "aria-label": "HEX" });
		const show = () => {
			square.style.setProperty("--hue", `hsl(${hue * 360} 100% 50%)`);
			squareKnob.style.left = saturation * 100 + "%";
			squareKnob.style.top = (1 - brightness) * 100 + "%";
			hueKnob.style.left = hue * 100 + "%";
			if (System.document.activeElement !== hexInput) {
				hexInput.value = convertHsvToHex(hue, saturation, brightness).slice(1).toUpperCase();
			}
		};
		const send = () => {
			isPicking = true;
			const hexText = convertHsvToHex(hue, saturation, brightness);
			this.#options.input(parseHexText(hexText));
			isPicking = false;
			show();
		};
		const listenDrag = (element, pick) => {
			let isPressed = false;
			element.addEventListener("pointerdown", (pointerEvent) => {
				isPressed = true;
				element.setPointerCapture(pointerEvent.pointerId);
				pick(pointerEvent);
			});
			element.addEventListener("pointermove", (pointerEvent) => {
				if (isPressed) {
					pick(pointerEvent);
				}
			});
			element.addEventListener("pointerup", () => {
				isPressed = false;
				this.#options.commit();
			});
		};
		const readRatio = (element, pointerEvent) => {
			const rect = element.getBoundingClientRect();
			return [clampValue((pointerEvent.clientX - rect.left) / rect.width, 0, 1), clampValue((pointerEvent.clientY - rect.top) / rect.height, 0, 1)];
		};
		listenDrag(square, (pointerEvent) => {
			const ratio = readRatio(square, pointerEvent);
			saturation = ratio[0];
			brightness = 1 - ratio[1];
			send();
		});
		listenDrag(hueBar, (pointerEvent) => {
			hue = System.Math.min(0.9999, readRatio(hueBar, pointerEvent)[0]);
			send();
		});
		const listenKeys = (element, step) => element.addEventListener("keydown", (keyboardEvent) => {
			const direction = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[keyboardEvent.key];
			if (direction !== undefined) {
				keyboardEvent.preventDefault();
				keyboardEvent.stopPropagation();
				step(direction);
				send();
				this.#options.commit();
			}
		});
		listenKeys(square, ([x, y]) => {
			saturation = clampValue(saturation + x * 0.02, 0, 1);
			brightness = clampValue(brightness + y * 0.02, 0, 1);
		});
		listenKeys(hueBar, ([x]) => {
			hue = clampValue(hue + x * 0.01, 0, 0.9999);
		});
		hexInput.addEventListener("keydown", (keyboardEvent) => {
			if (keyboardEvent.key !== "Escape") {
				if (!keyboardEvent.ctrlKey && !keyboardEvent.metaKey) { // 저장과 열기는 칸에 적는 중에도 듣는다.
					keyboardEvent.stopPropagation();
				}
			}
		});
		hexInput.addEventListener("input", () => {
			const match = /^#?([0-9a-f]{6})$/i.exec(hexInput.value.trim());
			if (match !== null) {
				[hue, saturation, brightness] = convertHexToHsv("#" + match[1].toLowerCase());
				send();
				this.#options.commit();
			}
		});
		this.#refreshPicker = () => {
			if (!isPicking && this.#color !== null && composeHexText(this.#color) !== convertHsvToHex(hue, saturation, brightness)) {
				[hue, saturation, brightness] = convertHexToHsv(composeHexText(this.#color));
				show();
			}
		};
		show();
		const picker = createElement("div", "picker", {}, [square, hueBar, createElement("label", "pickerRow", {}, [createElement("span", "", { text: "#" }), hexInput])]);
		openPopup(picker, this.#element.getBoundingClientRect(), "beside", () => {
			this.#refreshPicker = null;
			this.#options.commit();
		});
	}
}

//==============================================================================
// 선형 색을 "#rrggbb" 로. (고르는 칸은 화면 색을 보인다)
//==============================================================================
export function composeHexText(color) {
	return "#" + color.slice(0, 3).map((value) => {
		const amount = clampValue(value, 0, 1);
		const encoded = amount <= 0.0031308 ? amount * 12.92 : 1.055 * System.Math.pow(amount, 1 / 2.4) - 0.055;
		return System.Math.round(encoded * 255).toString(16).padStart(2, "0");
	}).join("");
}

//==============================================================================
// "#rrggbb" 를 선형 색으로. (넷째 자리까지 다듬어 파일을 읽기 쉽게)
//==============================================================================
export function parseHexText(hexText) {
	return [1, 3, 5].map((offset) => {
		const value = System.Number.parseInt(hexText.slice(offset, offset + 2), 16) / 255;
		const linear = value <= 0.04045 ? value / 12.92 : System.Math.pow((value + 0.055) / 1.055, 2.4);
		return roundValue(linear, 4);
	});
}

function convertHexToHsv(hexText) {
	const [red, green, blue] = [1, 3, 5].map((offset) => System.Number.parseInt(hexText.slice(offset, offset + 2), 16) / 255);
	const maximum = System.Math.max(red, green, blue);
	const range = maximum - System.Math.min(red, green, blue);
	let hue = 0;
	if (range > 0) {
		hue = maximum === red ? ((green - blue) / range + 6) % 6 : (maximum === green ? (blue - red) / range + 2 : (red - green) / range + 4);
	}
	return [hue / 6, maximum > 0 ? range / maximum : 0, maximum];
}

function convertHsvToHex(hue, saturation, brightness) {
	const readChannel = (offset) => {
		const position = (offset + hue * 6) % 6;
		const value = brightness - brightness * saturation * System.Math.max(0, System.Math.min(position, 4 - position, 1));
		return System.Math.round(value * 255).toString(16).padStart(2, "0");
	};
	return "#" + readChannel(5) + readChannel(3) + readChannel(1);
}


//==============================================================================
// 해의 방향 칸. (하늘을 위에서 본 둥근 판, 가운데가 머리 위이고 가장자리가 지평선)
//==============================================================================
export class SunField {
	/** @private @type { HTMLElement } */ #element;
	/** @private @type { HTMLElement } */ #knobElement;

	/**
	 * @param { object } options - { label, input (azimuth, elevation 도), commit }.
	 */
	constructor(options) {
		this.#knobElement = createElement("span", "sunKnob");
		this.#element = createElement("div", "sunField", { role: "application", "aria-label": options.label, title: options.label }, [createElement("span", "sunHorizon"), this.#knobElement]);
		let isPressed = false;
		const pick = (pointerEvent) => {
			const rect = this.#element.getBoundingClientRect();
			const x = (pointerEvent.clientX - rect.left) / rect.width * 2 - 1;
			const y = (pointerEvent.clientY - rect.top) / rect.height * 2 - 1;
			const radius = System.Math.min(1, System.Math.hypot(x, y));
			options.input(System.Math.round(System.Math.atan2(x, y) * 180 / System.Math.PI), System.Math.round(90 - radius * 100));
		};
		this.#element.addEventListener("pointerdown", (pointerEvent) => {
			isPressed = true;
			this.#element.setPointerCapture(pointerEvent.pointerId);
			pick(pointerEvent);
		});
		this.#element.addEventListener("pointermove", (pointerEvent) => {
			if (isPressed) {
				pick(pointerEvent);
			}
		});
		for (const eventName of ["pointerup", "pointercancel"]) {
			this.#element.addEventListener(eventName, () => {
				if (isPressed) {
					isPressed = false;
					options.commit();
				}
			});
		}
	}

	getElement() {
		return this.#element;
	}

	/**
	 * @param { number } azimuth - 방위. (도, 0 은 +Z)
	 * @param { number } elevation - 높이. (도)
	 */
	setValue(azimuth, elevation) {
		const radius = clampValue((90 - elevation) / 100, 0, 1) * 50;
		const angle = azimuth * System.Math.PI / 180;
		this.#knobElement.style.left = 50 + System.Math.sin(angle) * radius + "%";
		this.#knobElement.style.top = 50 + System.Math.cos(angle) * radius + "%";
	}
}
