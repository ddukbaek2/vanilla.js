//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { MESH_PARAMETER_TABLE } from "../../src/graphics3d/scene3ddocument.js";
import { readPrefabName } from "./prefabedits.js";
import { readList } from "./scenedata.js";
import { createButton, createElement } from "./viewercontrols.js";
import { createIcon } from "./viewericon.js";
import { readViewerText } from "./viewertext.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
const DRAG_DISTANCE = 6;
const AssetTab = System.Object.freeze({ create: "assetCreate", models: "assetModels", prefabs: "assetPrefabs", materials: "assetMaterials" });
const CREATE_ICON_TABLE = { terrain: "terrain", foliage: "foliage", pointLight: "light", spotLight: "spot", camera: "camera", probe: "probe", empty: "folder" };


//==============================================================================
// 아래의 애셋 칸. (기본 도형과 빛, 모델, 프리팹, 재질)
// - 누르면 화면 가운데에 놓고, 끌면 끄는 동안 놓일 자리에 미리 보인다. 재질은 누르면 고르고, 끌면 그 물체에 입힌다.
//==============================================================================
export class AssetPanel {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { SceneDocument } */ #document;
	/** @private @type { object } */ #handlers; // { execute, click (번호표), drag (번호표, x, y), drop, cancelDrag, contextMenu (x, y, 번호표), readThumbnail (번호표) => 주소 | null, readModelPathList, readPrefabPathList }.
	/** @private @type { HTMLElement } */ #element;
	/** @private @type { HTMLElement } */ #gridElement;
	/** @private @type { Map<string, HTMLButtonElement> } */ #tabTable;
	/** @private @type { HTMLButtonElement } */ #importButton;
	/** @private @type { HTMLButtonElement } */ #prefabButton;
	/** @private @type { HTMLButtonElement } */ #materialButton;
	/** @private @type { string } */ #tab;
	/** @private @type { Map<string, HTMLElement> } */ #cardTable;
	/** @private @type { string } */ #shownKey;

	constructor(document, handlers) {
		this.#document = document;
		this.#handlers = handlers;
		this.#tab = AssetTab.create;
		this.#cardTable = new System.Map();
		this.#shownKey = "";
		this.#tabTable = new System.Map(System.Object.values(AssetTab).map((name) => [name, createElement("button", "tab", { type: "button", role: "tab", text: readViewerText(name), onclick: () => this.showTab(name) })]));
		this.#importButton = createButton({ icon: "plus", text: readViewerText("importModel"), className: "small", click: () => handlers.execute("importModels") });
		this.#prefabButton = createButton({ icon: "plus", text: readViewerText("importPrefab"), className: "small", click: () => handlers.execute("importPrefabs") });
		this.#materialButton = createButton({ icon: "plus", text: readViewerText("newMaterial"), className: "small", click: () => handlers.execute("newMaterial", []) });
		const header = createElement("header", "panelHeader", {}, [createElement("div", "tabs", { role: "tablist" }, System.Array.from(this.#tabTable.values())), createElement("span", "assetHint", { text: readViewerText("assetHint") }), this.#importButton, this.#prefabButton, this.#materialButton]);
		this.#gridElement = createElement("div", "assetGrid", { role: "tabpanel" });
		this.#element = createElement("section", "panel assetPanel", { "aria-label": readViewerText("assets") }, [header, this.#gridElement]);
		this.#listen();
		this.showTab(this.#tab);
	}

	getElement() {
		return this.#element;
	}

	showTab(name) {
		this.#tab = name;
		for (const [tabName, button] of this.#tabTable) {
			button.setAttribute("aria-selected", String(tabName === name));
		}
		this.#importButton.hidden = name !== AssetTab.models;
		this.#prefabButton.hidden = name !== AssetTab.prefabs;
		this.#materialButton.hidden = name !== AssetTab.materials;
		this.#element.setAttribute("data-tab", name);
		this.#shownKey = "";
		this.refresh();
	}

	showModels() {
		this.showTab(AssetTab.models);
	}

	//==============================================================================
	// 프리팹 칸을 펴고 그 카드가 보이게 굴리기.
	//==============================================================================
	showPrefab(path) {
		this.showTab(AssetTab.prefabs);
		const card = this.#cardTable.get("prefab:" + path);
		if (card !== undefined) {
			card.scrollIntoView({ block: "nearest" });
			card.focus({ preventScroll: true });
		}
	}

	//==============================================================================
	// 카드 맞추기.
	//==============================================================================
	refresh() {
		const itemList = this.#readItems();
		const key = itemList.map((item) => `${item.id}|${item.isMissing}`).join("\n");
		if (key !== this.#shownKey) {
			this.#shownKey = key;
			this.#cardTable = new System.Map(itemList.map((item) => [item.id, this.#createCard(item)]));
			this.#gridElement.replaceChildren(...this.#cardTable.values());
			if (itemList.length === 0) {
				this.#gridElement.appendChild(createElement("p", "assetEmpty", { text: readViewerText(this.#tab === AssetTab.models ? "modelsEmpty" : (this.#tab === AssetTab.prefabs ? "prefabsEmpty" : "materialsEmpty")) }));
			}
		}
		const selection = this.#document.getSelection();
		for (const [id, card] of this.#cardTable) {
			card.classList.toggle("isSelected", id.startsWith("material:") && selection.includes(id));
			const address = this.#handlers.readThumbnail(id);
			if (address !== null && card.thumbnailAddress !== address) {
				card.thumbnailAddress = address;
				const image = createElement("img", "", { alt: "", draggable: "false" });
				image.src = address;
				card.firstChild.replaceChildren(image);
			}
		}
	}

	#readItems() {
		const data = this.#document.getData();
		if (this.#tab === AssetTab.create) {
			return [...System.Object.keys(MESH_PARAMETER_TABLE).map((type) => ({ id: "mesh:" + type, text: readViewerText("mesh." + type), icon: "mesh" })), ...System.Object.keys(CREATE_ICON_TABLE).map((name) => ({ id: "create:" + name, text: readViewerText(name === "empty" ? "emptyObject" : name), icon: CREATE_ICON_TABLE[name] }))];
		}
		if (this.#tab === AssetTab.models) {
			return this.#handlers.readModelPathList().map((path) => ({ id: "model:" + path, text: path.slice(path.lastIndexOf("/") + 1), icon: "model", isMissing: this.#document.getMissingFileList().includes(path) }));
		}
		if (this.#tab === AssetTab.prefabs) {
			return this.#handlers.readPrefabPathList().map((path) => ({ id: "prefab:" + path, text: readPrefabName(path), icon: "prefab", isPrefab: true, isMissing: this.#document.hasMissingFile({ prefab: path }) }));
		}
		return readList(data, "materials").map((material) => ({ id: "material:" + material.name, text: material.name, icon: "material" }));
	}

	#createCard(item) {
		return createElement("button", "assetCard" + (item.isPrefab === true ? " isPrefab" : "") + (item.isMissing === true ? " isMissing" : ""), { type: "button", "data-id": item.id, title: item.isMissing === true ? readViewerText(item.isPrefab === true ? "prefabMissing" : "modelMissing", [item.id.slice(item.id.indexOf(":") + 1)]) : item.text }, [
			createElement("span", "assetPicture", {}, [createIcon(item.isMissing === true ? "warning" : item.icon, 30)]), createElement("span", "assetName", { text: item.text }),
		]);
	}

	//==============================================================================
	// 누름과 끌기 듣기.
	//==============================================================================
	#listen() {
		const grid = this.#gridElement;
		let press = null;
		const readId = (target) => {
			const card = target.closest(".assetCard");
			return card !== null ? card.getAttribute("data-id") : null;
		};
		grid.addEventListener("pointerdown", (pointerEvent) => {
			const id = readId(pointerEvent.target);
			if (id !== null && pointerEvent.button === 0) {
				press = { id: id, pointerId: pointerEvent.pointerId, startX: pointerEvent.clientX, startY: pointerEvent.clientY, isDragging: false, isTouch: pointerEvent.pointerType === "touch" };
			}
		});
		System.addEventListener("pointermove", (pointerEvent) => {
			if (press === null || pointerEvent.pointerId !== press.pointerId || press.isTouch) {
				return;
			}
			if (!press.isDragging && System.Math.hypot(pointerEvent.clientX - press.startX, pointerEvent.clientY - press.startY) >= DRAG_DISTANCE) {
				press.isDragging = true;
				System.document.body.classList.add("isPlacing");
			}
			if (press.isDragging) {
				this.#handlers.drag(press.id, pointerEvent.clientX, pointerEvent.clientY);
			}
		});
		const cancel = () => {
			if (press !== null && press.isDragging) {
				this.#handlers.cancelDrag();
				System.document.body.classList.remove("isPlacing");
			}
			press = null;
		};
		System.addEventListener("pointerup", (pointerEvent) => {
			if (press === null || pointerEvent.pointerId !== press.pointerId) {
				return;
			}
			if (press.isDragging) {
				System.document.body.classList.remove("isPlacing");
				this.#handlers.drop(press.id);
				grid.addEventListener("click", (mouseEvent) => mouseEvent.stopImmediatePropagation(), { capture: true, once: true });
				System.setTimeout(() => grid.dispatchEvent(new System.Event("click")), 0); // 끌고 난 뒤의 click 이 없었으면 여기서 지운다.
			}
			press = null;
		});
		System.addEventListener("pointercancel", cancel);
		System.addEventListener("keydown", (keyboardEvent) => {
			if (keyboardEvent.key === "Escape" && press !== null && press.isDragging) {
				keyboardEvent.stopImmediatePropagation();
				cancel();
			}
		}, true);
		grid.addEventListener("click", (mouseEvent) => {
			const id = mouseEvent.target instanceof System.Element ? readId(mouseEvent.target) : null;
			if (id !== null) {
				this.#handlers.click(id);
			}
		});
		grid.addEventListener("contextmenu", (mouseEvent) => {
			mouseEvent.preventDefault();
			const id = readId(mouseEvent.target);
			if (id !== null && (id.startsWith("material:") || id.startsWith("prefab:"))) {
				this.#handlers.contextMenu(mouseEvent.clientX, mouseEvent.clientY, id);
			}
		});
	}
}
