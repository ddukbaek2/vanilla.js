//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { isSpotLight, parseId } from "./placement.js";
import { readPointLights } from "./sceneedits.js";
import { isShapedObject, readList } from "./scenedata.js";
import { createButton, createElement } from "./viewercontrols.js";
import { createIcon } from "./viewericon.js";
import { readViewerText } from "./viewertext.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
const ROW_HEIGHT = 26;
const TOUCH_ROW_HEIGHT = 40;
const EXTRA_ROW_COUNT = 6; // 보이는 자리 위아래로 더 짓는 줄.
const INDENT = 14;
const DRAG_DISTANCE = 5;
const AUTO_SCROLL_MARGIN = 24;


//==============================================================================
// 왼쪽의 하이어라키. (해, 카메라, 빛, 프로브와 물체의 나무)
// - 보이는 줄만 짓는다. 물체가 수천이어도 요소는 화면에 드는 만큼이다.
// - 끌어서 부모와 차례를 바꾼다. (줄의 위아래 끝은 사이로, 가운데는 안으로) 애셋 칸에 끌어 놓으면 프리팹이 된다.
// - 프리팹은 한 줄이고 색이 다르다. (안의 물체는 원본 파일의 것이라 여기서 고치지 않는다)
//==============================================================================
export class HierarchyPanel {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { SceneDocument } */ #document;
	/** @private @type { object } */ #handlers; // { execute, contextMenu, rename, reparent, setVisible, setLocked, isLocked }.
	/** @private @type { HTMLElement } */ #element;
	/** @private @type { HTMLElement } */ #scrollElement;
	/** @private @type { HTMLElement } */ #spaceElement;
	/** @private @type { HTMLElement } */ #emptyElement;
	/** @private @type { HTMLElement } */ #dropElement;
	/** @private @type { HTMLInputElement } */ #searchInput;
	/** @private @type { Array<object> } */ #rowList; // { id, name, icon, depth, hasChildren, isOpen, note }.
	/** @private @type { Map<string, HTMLElement> } */ #shownTable;
	/** @private @type { Set<string> } */ #closedSet; // 접은 물체의 이름.
	/** @private @type { Array<string> } */ #revealedSelection; // 줄을 보이게 맞춘 고른 것.
	/** @private @type { string | null } */ #anchorId; // Shift 로 이어 고를 때의 시작.
	/** @private @type { string | null } */ #editingId;
	/** @private @type { object | null } */ #press;
	/** @private @type { object | null } */ #drop; // { parentName, beforeName }.
	/** @private @type { any } */ #rowSource; // 줄을 지은 문서.

	constructor(document, handlers) {
		this.#document = document;
		this.#handlers = handlers;
		this.#rowList = [];
		this.#shownTable = new System.Map();
		this.#closedSet = new System.Set();
		this.#revealedSelection = [];
		this.#anchorId = null;
		this.#editingId = null;
		this.#press = null;
		this.#drop = null;
		this.#rowSource = null;
		this.#searchInput = createElement("input", "searchInput", { type: "search", placeholder: readViewerText("searchObjects"), "aria-label": readViewerText("searchObjects"), spellcheck: "false" });
		this.#searchInput.addEventListener("input", () => this.refresh(true));
		this.#searchInput.addEventListener("keydown", (keyboardEvent) => {
			if (!keyboardEvent.ctrlKey && !keyboardEvent.metaKey) { // 저장과 열기는 칸에 적는 중에도 듣는다.
				keyboardEvent.stopPropagation();
			}
			if (keyboardEvent.key === "Escape") {
				this.#searchInput.value = "";
				this.#searchInput.blur();
				this.refresh(true);
			}
		});
		this.#spaceElement = createElement("div", "treeSpace");
		this.#dropElement = createElement("div", "treeDrop", { hidden: true });
		this.#emptyElement = createElement("div", "treeEmpty", {}, [createElement("p", "", { text: readViewerText("treeEmpty") })]);
		this.#scrollElement = createElement("div", "treeScroll", { tabindex: "0", role: "tree", "aria-multiselectable": "true", "aria-label": readViewerText("hierarchy") }, [this.#spaceElement, this.#emptyElement]);
		this.#spaceElement.appendChild(this.#dropElement);
		const addButton = createButton({ icon: "plus", title: readViewerText("add"), click: () => handlers.execute("openAddMenu", addButton.getBoundingClientRect()) });
		addButton.setAttribute("data-popup-owner", "");
		const header = createElement("header", "panelHeader", {}, [createElement("div", "searchField", {}, [createIcon("search", 13), this.#searchInput]), addButton]);
		this.#element = createElement("section", "panel hierarchyPanel", { "aria-label": readViewerText("hierarchy") }, [header, this.#scrollElement]);
		this.#listen();
	}

	getElement() {
		return this.#element;
	}

	#readRowHeight() {
		return System.matchMedia("(pointer: coarse)").matches ? TOUCH_ROW_HEIGHT : ROW_HEIGHT;
	}

	//==============================================================================
	// 문서와 고른 것에 맞추기. (끄는 동안처럼 이름과 부모가 그대로면 줄은 다시 짓지 않는다)
	//==============================================================================
	refresh(isForced = false) {
		const data = this.#document.getData();
		if (isForced || this.#rowSource !== data) {
			this.#rowSource = data;
			this.#rowList = this.#readRows(data);
			this.#emptyElement.hidden = readList(data, "objects").length > 0 || this.#searchInput.value !== "";
		}
		this.#spaceElement.style.height = this.#rowList.length * this.#readRowHeight() + "px";
		this.#showRows();
	}

	#readRows(data) {
		const rowList = [];
		const layout = this.#document.getLayout();
		const word = this.#searchInput.value.trim().toLowerCase();
		const add = (row) => {
			if (word === "" || row.name.toLowerCase().includes(word)) {
				rowList.push(row);
			}
		};
		add({ id: "sun", name: readViewerText("sun"), icon: "sun", depth: 0 });
		const activeName = data.activeCamera !== undefined ? data.activeCamera : (readList(data, "cameras").length > 0 ? readList(data, "cameras")[0].name : null);
		const attachedTable = new System.Map(); // 부모의 이름 → 달린 카메라와 반사 프로브의 줄. (맨 위는 빈 글)
		const attach = (settings, row) => {
			const parentName = settings.parent !== undefined && layout.findObject(settings.parent) !== null ? settings.parent : "";
			attachedTable.set(parentName, [...(attachedTable.has(parentName) ? attachedTable.get(parentName) : []), row]);
		};
		for (const camera of readList(data, "cameras")) {
			attach(camera, { id: "camera:" + camera.name, name: camera.name, icon: "camera", depth: 0, note: camera.name === activeName && readList(data, "cameras").length > 1 ? readViewerText("activeShort") : undefined });
		}
		readList(data, "reflectionProbes").forEach((probe, index) => attach(probe, { id: "probe:" + index, name: probe.name !== undefined ? probe.name : `${readViewerText("probe")} ${index + 1}`, icon: "probe", depth: 0 }));
		const addAttached = (parentName, kind, depth) => (attachedTable.has(parentName) ? attachedTable.get(parentName) : []).filter((row) => row.icon === kind).forEach((row) => add({ ...row, depth: depth, parentName: parentName }));
		addAttached("", "camera", 0);
		readPointLights(data).forEach((light, index) => {
			const isSpot = isSpotLight(light);
			add({ id: "light:" + index, name: `${readViewerText(isSpot ? "spotLight" : "pointLight")} ${index + 1}`, icon: isSpot ? "spot" : "light", depth: 0 });
		});
		addAttached("", "probe", 0);
		const addBranch = (name, depth) => {
			const object = layout.findObject(name);
			const childNameList = layout.getChildNameList(name);
			const isOpen = !this.#closedSet.has(name);
			const isMissing = this.#document.hasMissingFile(object);
			const isSlot = object.isSlot === true && !isShapedObject(object);
			add({
				id: "object:" + name, name: name, icon: isMissing ? "warning" : (object.mesh !== undefined ? "mesh" : (object.model !== undefined ? "model" : (object.prefab !== undefined ? "prefab" : (object.terrain !== undefined ? "terrain" : (object.foliage !== undefined ? "foliage" : (object.light !== undefined ? (isSpotLight(object.light) ? "spot" : "light") : "folder")))))), depth: word === "" ? depth : 0, hasChildren: word === "" && (childNameList.length > 0 || attachedTable.has(name)), isOpen: isOpen, isObject: true,
				isHidden: object.isVisible === false, isShown: layout.isShown(name), isLocked: this.#handlers.isLocked("object:" + name), isMissing: isMissing, isPrefab: object.prefab !== undefined, note: isMissing ? readViewerText("missingShort") : (isSlot ? readViewerText("slotEmpty") : undefined),
			});
			if (isOpen || word !== "") {
				["camera", "probe"].forEach((kind) => addAttached(name, kind, word === "" ? depth + 1 : 0));
				childNameList.forEach((childName) => addBranch(childName, depth + 1));
			}
		};
		layout.getChildNameList("").forEach((name) => addBranch(name, 0));
		return rowList;
	}

	//==============================================================================
	// 보이는 줄만 짓기.
	//==============================================================================
	#showRows() {
		const rowHeight = this.#readRowHeight();
		const start = System.Math.max(0, System.Math.floor(this.#scrollElement.scrollTop / rowHeight) - EXTRA_ROW_COUNT);
		const end = System.Math.min(this.#rowList.length, System.Math.ceil((this.#scrollElement.scrollTop + this.#scrollElement.clientHeight) / rowHeight) + EXTRA_ROW_COUNT);
		const selectionSet = new System.Set(this.#document.getSelection());
		const usedSet = new System.Set();
		for (let index = start; index < end; ++index) {
			const row = this.#rowList[index];
			const isSelected = selectionSet.has(row.id);
			usedSet.add(row.id);
			const key = `${row.name}|${row.icon}|${row.depth}|${row.hasChildren}|${row.isOpen}|${row.isHidden}|${row.isShown}|${row.isLocked}|${row.isPrefab}|${row.note}`;
			let element = this.#shownTable.get(row.id);
			if (element === undefined || (element.rowKey !== key && row.id !== this.#editingId)) {
				const nextElement = this.#createRow(row, key);
				if (element !== undefined) {
					element.replaceWith(nextElement);
				}
				else {
					this.#spaceElement.appendChild(nextElement);
				}
				element = nextElement;
				this.#shownTable.set(row.id, element);
			}
			const top = index * rowHeight + "px";
			if (element.style.top !== top) {
				element.style.top = top;
			}
			element.classList.toggle("isSelected", isSelected);
			element.setAttribute("aria-selected", String(isSelected));
		}
		for (const [id, element] of this.#shownTable) {
			if (!usedSet.has(id)) {
				element.remove();
				this.#shownTable.delete(id);
			}
		}
	}

	#createRow(row, key) {
		const element = createElement("div", "treeRow" + (row.isShown === false ? " isDimmed" : "") + (row.isPrefab === true ? " isPrefab" : "") + (row.isMissing === true ? " isMissing" : ""), { role: "treeitem", "data-id": row.id, "aria-level": row.depth + 1, "aria-expanded": row.hasChildren === true ? String(row.isOpen) : undefined });
		element.rowKey = key;
		element.style.paddingLeft = 6 + row.depth * INDENT + "px";
		const foldElement = createElement("span", "treeFold" + (row.isOpen === true ? " isOpen" : ""), { "data-action": row.hasChildren === true ? "fold" : undefined }, [row.hasChildren === true ? createIcon("chevron", 11) : null]);
		element.append(foldElement, createIcon(row.icon, 15), createElement("span", "treeName", { text: row.name, title: row.name }));
		if (row.note !== undefined) {
			element.appendChild(createElement("span", "treeNote", { text: row.note }));
		}
		if (row.isObject === true) {
			element.append(
				createElement("button", "treeButton" + (row.isLocked ? " isOn" : ""), { type: "button", tabindex: "-1", "data-action": "lock", title: readViewerText(row.isLocked ? "unlock" : "lock"), "aria-label": readViewerText(row.isLocked ? "unlock" : "lock") }, [createIcon(row.isLocked ? "lock" : "unlock", 13)]),
				createElement("button", "treeButton" + (row.isHidden ? " isOn" : ""), { type: "button", tabindex: "-1", "data-action": "visible", title: readViewerText(row.isHidden ? "show" : "hide"), "aria-label": readViewerText(row.isHidden ? "show" : "hide") }, [createIcon(row.isHidden ? "eyeOff" : "eye", 14)]),
			);
		}
		return element;
	}

	//==============================================================================
	// 듣기.
	//==============================================================================
	#listen() {
		const element = this.#scrollElement;
		element.addEventListener("scroll", () => this.#showRows(), { passive: true });
		new System.ResizeObserver(() => this.#showRows()).observe(element);
		element.addEventListener("pointerdown", (pointerEvent) => this.#pointerDown(pointerEvent));
		element.addEventListener("pointermove", (pointerEvent) => this.#pointerMove(pointerEvent));
		element.addEventListener("pointerup", (pointerEvent) => this.#pointerUp(pointerEvent));
		element.addEventListener("pointercancel", () => this.#cancelPress());
		element.addEventListener("dblclick", (mouseEvent) => {
			if (readRowId(mouseEvent.target) !== null && mouseEvent.target.closest("[data-action]") === null) {
				this.#handlers.execute("fitModel");
			}
		});
		element.addEventListener("contextmenu", (mouseEvent) => {
			mouseEvent.preventDefault();
			const id = readRowId(mouseEvent.target);
			if (id !== null && !this.#document.getSelection().includes(id)) {
				this.#document.setSelection([id]);
			}
			this.#handlers.contextMenu(mouseEvent.clientX, mouseEvent.clientY, id);
		});
		element.addEventListener("keydown", (keyboardEvent) => this.#keyDown(keyboardEvent));
	}

	#pointerDown(pointerEvent) {
		if (pointerEvent.button !== 0 || pointerEvent.target.closest(".treeRename") !== null) {
			return;
		}
		const id = readRowId(pointerEvent.target);
		const actionElement = pointerEvent.target.closest("[data-action]");
		if (id !== null && actionElement !== null) {
			this.#runAction(id, actionElement.getAttribute("data-action"), pointerEvent.altKey);
			return;
		}
		if (id === null) {
			this.#document.setSelection([]);
			return;
		}
		const selection = this.#document.getSelection();
		const isCommand = pointerEvent.ctrlKey || pointerEvent.metaKey;
		if (pointerEvent.shiftKey && this.#anchorId !== null) {
			this.#selectRange(this.#anchorId, id);
		}
		else if (isCommand) {
			this.#document.setSelection(selection.includes(id) ? selection.filter((entry) => entry !== id) : [...selection, id]);
			this.#anchorId = id;
		}
		else {
			if (!selection.includes(id)) {
				this.#document.setSelection([id]);
			}
			this.#anchorId = id;
		}
		this.#press = { id: id, pointerId: pointerEvent.pointerId, startX: pointerEvent.clientX, startY: pointerEvent.clientY, isDragging: false, isPlain: !pointerEvent.shiftKey && !isCommand, isTouch: pointerEvent.pointerType === "touch" };
	}

	#selectRange(fromId, toId) {
		const [from, to] = [fromId, toId].map((id) => this.#rowList.findIndex((row) => row.id === id));
		if (from < 0 || to < 0) {
			this.#document.setSelection([toId]);
			return;
		}
		const idList = this.#rowList.slice(System.Math.min(from, to), System.Math.max(from, to) + 1).map((row) => row.id);
		this.#document.setSelection([...idList.filter((id) => id !== toId), toId]);
	}

	#runAction(id, action, isAlt) {
		const name = parseId(id).key;
		if (action === "fold") {
			const isOpen = !this.#closedSet.has(name);
			const nameList = isAlt ? this.#document.getLayout().readBranchNameList(name) : [name];
			nameList.forEach((entry) => isOpen ? this.#closedSet.add(entry) : this.#closedSet.delete(entry));
			this.refresh(true);
			return;
		}
		// 고른 것 가운데 하나의 단추면 고른 것 모두에.
		const selectedNameList = this.#document.getSelectedObjectNameList();
		const nameList = selectedNameList.includes(name) ? selectedNameList : [name];
		const row = this.#rowList.find((entry) => entry.id === id);
		if (action === "visible") {
			this.#handlers.setVisible(nameList, row.isHidden);
		}
		else {
			this.#handlers.setLocked(nameList, !row.isLocked);
		}
	}

	//==============================================================================
	// 끌어서 부모와 차례 바꾸기.
	//==============================================================================
	#pointerMove(pointerEvent) {
		const press = this.#press;
		if (press === null || pointerEvent.pointerId !== press.pointerId || press.id === "sun" || press.isTouch) {
			return;
		}
		if (!press.isDragging) {
			if (System.Math.hypot(pointerEvent.clientX - press.startX, pointerEvent.clientY - press.startY) < DRAG_DISTANCE) {
				return;
			}
			press.isDragging = true;
			this.#scrollElement.setPointerCapture(press.pointerId);
			this.#scrollElement.classList.add("isDragging");
		}
		if (isOverAssets(pointerEvent)) {
			this.#drop = null;
			this.#showDrop();
			return;
		}
		const rect = this.#scrollElement.getBoundingClientRect();
		if (pointerEvent.clientY < rect.top + AUTO_SCROLL_MARGIN) {
			this.#scrollElement.scrollTop -= 10;
		}
		else if (pointerEvent.clientY > rect.bottom - AUTO_SCROLL_MARGIN) {
			this.#scrollElement.scrollTop += 10;
		}
		this.#drop = this.#readDrop(pointerEvent.clientY - rect.top + this.#scrollElement.scrollTop);
		this.#showDrop();
	}

	#readDrop(y) {
		const rowHeight = this.#readRowHeight();
		const layout = this.#document.getLayout();
		const index = System.Math.floor(y / rowHeight);
		const row = this.#rowList[index];
		if (row === undefined) {
			return { parentName: null, beforeName: null, top: this.#rowList.length * rowHeight, depth: 0, isInside: false };
		}
		if (row.isObject !== true) {
			// 해와 이름 없는 빛과 달리지 않은 것 위에 놓으면 맨 위로 뗀다.
			return row.parentName === undefined || row.parentName === "" ? { parentName: null, beforeName: null, top: index * rowHeight, depth: 0, isInside: true } : { parentName: row.parentName, beforeName: null, top: index * rowHeight, depth: row.depth, isInside: false };
		}
		const movedNameSet = new System.Set(layout.readRootNameList(this.#document.getSelectedObjectNameList()).flatMap((name) => layout.readBranchNameList(name)));
		if (movedNameSet.has(row.name)) {
			return null;
		}
		const ratio = y / rowHeight - index;
		if (ratio > 0.3 && ratio < 0.7) {
			return { parentName: row.name, beforeName: null, top: index * rowHeight, depth: row.depth, isInside: true };
		}
		const object = layout.findObject(row.name);
		const parentName = object.parent !== undefined ? object.parent : null;
		if (ratio <= 0.3) {
			return { parentName: parentName, beforeName: row.name, top: index * rowHeight, depth: row.depth, isInside: false };
		}
		if (row.hasChildren && row.isOpen) {
			const firstChildName = layout.getChildNameList(row.name).find((name) => !movedNameSet.has(name));
			return { parentName: row.name, beforeName: firstChildName !== undefined ? firstChildName : null, top: (index + 1) * rowHeight, depth: row.depth + 1, isInside: false };
		}
		const siblingList = layout.getChildNameList(parentName !== null ? parentName : "").filter((name) => !movedNameSet.has(name));
		const nextName = siblingList[siblingList.indexOf(row.name) + 1];
		return { parentName: parentName, beforeName: nextName !== undefined ? nextName : null, top: (index + 1) * rowHeight, depth: row.depth, isInside: false };
	}

	#showDrop() {
		const drop = this.#drop;
		this.#dropElement.hidden = drop === null;
		if (drop !== null) {
			this.#dropElement.className = "treeDrop" + (drop.isInside ? " isInside" : "");
			this.#dropElement.style.top = drop.top + "px";
			this.#dropElement.style.height = drop.isInside ? this.#readRowHeight() + "px" : "0";
			this.#dropElement.style.left = (drop.isInside ? 2 : 8 + drop.depth * INDENT) + "px";
		}
	}

	#pointerUp(pointerEvent) {
		const press = this.#press;
		if (press === null || pointerEvent.pointerId !== press.pointerId) {
			return;
		}
		const drop = this.#drop;
		this.#cancelPress();
		if (press.isDragging) {
			if (isOverAssets(pointerEvent)) {
				this.#handlers.execute("createPrefab");
			}
			else if (drop !== null) {
				if (drop.parentName !== null) {
					this.#closedSet.delete(drop.parentName);
				}
				this.#handlers.reparent(this.#document.getSelection().filter((id) => id !== "sun"), drop.parentName, drop.beforeName);
			}
		}
		else if (press.isPlain) {
			this.#document.setSelection([press.id]);
		}
	}

	#cancelPress() {
		this.#press = null;
		this.#drop = null;
		this.#scrollElement.classList.remove("isDragging");
		this.#showDrop();
	}

	//==============================================================================
	// 글쇠. (위아래로 고르고, 좌우로 접고 펴고, Enter 와 F2 로 이름을 바꾼다)
	//==============================================================================
	#keyDown(keyboardEvent) {
		const selection = this.#document.getSelection();
		const index = this.#rowList.findIndex((row) => row.id === selection[selection.length - 1]);
		const row = this.#rowList[index];
		const step = { ArrowUp: -1, ArrowDown: 1 }[keyboardEvent.key];
		if (step !== undefined) {
			keyboardEvent.preventDefault();
			keyboardEvent.stopPropagation();
			const nextRow = this.#rowList[System.Math.min(this.#rowList.length - 1, System.Math.max(0, index + step))];
			if (nextRow !== undefined) {
				this.#document.setSelection(keyboardEvent.shiftKey && !selection.includes(nextRow.id) ? [...selection, nextRow.id] : [nextRow.id]);
				this.#anchorId = nextRow.id;
				this.reveal(nextRow.id);
			}
		}
		else if ((keyboardEvent.key === "ArrowLeft" || keyboardEvent.key === "ArrowRight") && row !== undefined && row.isObject === true) {
			keyboardEvent.preventDefault();
			keyboardEvent.stopPropagation();
			const isOpening = keyboardEvent.key === "ArrowRight";
			if (row.hasChildren && row.isOpen !== isOpening) {
				this.#runAction(row.id, "fold", keyboardEvent.altKey);
			}
			else if (!isOpening && this.#document.getLayout().findObject(row.name).parent !== undefined) {
				this.#document.setSelection(["object:" + this.#document.getLayout().findObject(row.name).parent]);
			}
		}
		else if ((keyboardEvent.key === "Enter" || keyboardEvent.key === "F2") && row !== undefined) {
			keyboardEvent.preventDefault();
			keyboardEvent.stopPropagation();
			this.startRename(row.id);
		}
	}

	//==============================================================================
	// 고른 것이 바뀌었으면 그 줄이 보이게. (놓기, 복제, 묶기, 되돌리기로 바뀐 것도, 여럿이면 하나도 안 보일 때만)
	//==============================================================================
	revealSelection() {
		const selection = this.#document.getSelection();
		if (selection === this.#revealedSelection) {
			return;
		}
		const isChanged = selection.join("\n") !== this.#revealedSelection.join("\n");
		this.#revealedSelection = selection;
		const rowIdList = selection.filter((id) => !id.startsWith("material:"));
		if (isChanged && rowIdList.length > 0 && (rowIdList.length === 1 || !rowIdList.some((id) => this.#isRowShown(id)))) {
			this.reveal(rowIdList[rowIdList.length - 1]);
		}
	}

	#isRowShown(id) {
		const index = this.#rowList.findIndex((row) => row.id === id);
		const rowHeight = this.#readRowHeight();
		return index >= 0 && index * rowHeight >= this.#scrollElement.scrollTop && (index + 1) * rowHeight <= this.#scrollElement.scrollTop + this.#scrollElement.clientHeight;
	}

	//==============================================================================
	// 그 줄이 보이게. (접힌 부모를 펴고 굴린다)
	//==============================================================================
	reveal(id) {
		const attachedParentName = this.#readAttachedParentName(id);
		if (id.startsWith("object:") || attachedParentName !== null) {
			const layout = this.#document.getLayout();
			let isOpened = attachedParentName !== null && this.#closedSet.delete(attachedParentName);
			for (let object = layout.findObject(attachedParentName !== null ? attachedParentName : id.slice(7)); object !== null && object.parent !== undefined; object = layout.findObject(object.parent)) {
				isOpened = this.#closedSet.delete(object.parent) || isOpened;
			}
			if (isOpened) {
				this.refresh(true);
			}
		}
		const index = this.#rowList.findIndex((row) => row.id === id);
		if (index < 0) {
			return;
		}
		const rowHeight = this.#readRowHeight();
		const element = this.#scrollElement;
		if (index * rowHeight < element.scrollTop) {
			element.scrollTop = index * rowHeight;
		}
		else if ((index + 1) * rowHeight > element.scrollTop + element.clientHeight) {
			element.scrollTop = (index + 1) * rowHeight - element.clientHeight;
		}
		this.#showRows();
	}

	#readAttachedParentName(id) {
		const { kind, key } = parseId(id);
		const data = this.#document.getData();
		const settings = kind === "camera" ? readList(data, "cameras").find((camera) => camera.name === key) : (kind === "probe" ? readList(data, "reflectionProbes")[System.Number(key)] : undefined);
		return settings !== undefined && settings.parent !== undefined ? settings.parent : null;
	}

	//==============================================================================
	// 제자리에서 이름 바꾸기.
	//==============================================================================
	startRename(id) {
		if (!["object", "camera", "probe", "light"].includes(parseId(id).kind)) {
			return;
		}
		this.reveal(id);
		const element = this.#shownTable.get(id);
		if (element === undefined) {
			return;
		}
		const nameElement = element.querySelector(".treeName");
		const input = createElement("input", "treeRename", { type: "text", spellcheck: "false", "aria-label": readViewerText("name") });
		input.value = nameElement.textContent;
		this.#editingId = id;
		let isDone = false;
		const finish = (isAccepted) => {
			if (isDone) {
				return;
			}
			isDone = true;
			this.#editingId = null;
			element.rowKey = "";
			const name = input.value.trim();
			if (isAccepted && name !== "" && name !== nameElement.textContent) {
				this.#handlers.rename(id, name);
			}
			this.refresh(true);
			this.#scrollElement.focus({ preventScroll: true });
		};
		input.addEventListener("keydown", (keyboardEvent) => {
			if (!keyboardEvent.ctrlKey && !keyboardEvent.metaKey) { // 저장과 열기는 칸에 적는 중에도 듣는다.
				keyboardEvent.stopPropagation();
			}
			if (keyboardEvent.key === "Enter") {
				finish(true);
			}
			else if (keyboardEvent.key === "Escape") {
				finish(false);
			}
		});
		input.addEventListener("blur", () => finish(true));
		nameElement.replaceWith(input);
		input.focus();
		input.select();
	}
}


//==============================================================================
// 전역 함수 목록.
//==============================================================================
function isOverAssets(pointerEvent) {
	const element = System.document.elementFromPoint(pointerEvent.clientX, pointerEvent.clientY);
	return element !== null && element.closest(".assetPanel") !== null;
}

function readRowId(target) {
	const row = target.closest(".treeRow");
	return row !== null ? row.getAttribute("data-id") : null;
}
