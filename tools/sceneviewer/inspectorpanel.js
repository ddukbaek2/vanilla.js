//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { ShadowFilter } from "../../src/core/qualitysettings.js";
import { ToneMapping } from "../../src/graphics3d/postprocessstack.js";
import { isSameSceneValue, MATERIAL_TYPE_LIST, MESH_PARAMETER_TABLE } from "../../src/graphics3d/scene3ddocument.js";
import { isSpotLight, parseId, readCameraView } from "./placement.js";
import { countMaterialUsers } from "./sceneedits.js";
import { readModelCredit } from "./scenefile.js";
import { NameMaker, readList, readTexturePath, readTransform, readValue, ROTATION_DIGIT_COUNT, writeValue } from "./scenedata.js";
import { clampValue, convertEulerToQuaternion, convertQuaternionToEuler, DEGREES_PER_RADIAN, readBoundsSize, roundValue, roundVector } from "./scenemath.js";
import { LAYER_PRESET_LIST, readLayerList, readLayerTexturePath, TERRAIN_LAYER_LIMIT } from "./terrainassets.js";
import { BRUSH_RADIUS_RANGE, TERRAIN_BRUSH_LIST } from "./terraintool.js";
import { ColorField, composeHexText, createButton, createElement, NumberField, openMenu, SelectField, setPressed, SunField, ToggleField } from "./viewercontrols.js";
import { createIcon } from "./viewericon.js";
import { hasViewerText, readViewerText } from "./viewertext.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
const AXIS_NAME_LIST = ["X", "Y", "Z"];
const TRANSFORM_KEY_LIST = ["position", "rotation", "scale"];
const EnvironmentKind = System.Object.freeze({ none: "environmentNone", sky: "environmentSky", file: "environmentFile" });
const WHOLE_NUMBER_NAME_SET = new System.Set(["segments", "widthSegments", "heightSegments", "radialSegments", "capSegments", "tubularSegments"]);
const VRM_FILE_PATTERN = /\.vrm$/i;
const DEFAULT_FOLDED_LIST = ["terrainInfo", "ambientLight", "outline", "meshDetail", "cameraClip", "materialMore", "drawing"];


//==============================================================================
// 오른쪽의 인스펙터. (고른 것의 값, 아무것도 고르지 않으면 씬 전체의 설정)
// - 칸마다 문서의 경로에서 읽고 문서의 경로에 쓴다. 칸은 고른 것이 바뀔 때만 다시 짓고, 값이 바뀌면 글자만 맞춘다.
// - 여럿을 고르면 같은 갈래의 것에 함께 쓴다. 값이 서로 다르면 "섞임" 으로 보인다.
//==============================================================================
export class InspectorPanel {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { SceneDocument } */ #document;
	/** @private @type { SceneViewport } */ #viewport;
	/** @private @type { object } */ #handlers; // { execute, rename, chooseFile, changeBrush, readTerrainPicture, ... }.
	/** @private @type { HTMLElement } */ #element;
	/** @private @type { HTMLElement } */ #bodyElement;
	/** @private @type { Array<Function> } */ #refreshList; // 값이 바뀌면 부를 것들.
	/** @private @type { Array<Array<any>> } */ #baseList; // 고른 것들의 문서 경로.
	/** @private @type { Set<string> } */ #foldedSet; // 접은 묶음. (다시 지어도 접힌 채)
	/** @private @type { string } */ #structureKey;
	/** @private @type { Map<string, Array<number>> } */ #tintTable; // 세기를 0 으로 내려도 남길 빛깔.
	/** @private @type { object } */ #eulerCache; // { key, euler }. (쿼터니언을 거치며 각이 튀지 않게)
	/** @private @type { boolean } */ #isScaleLinked;
	/** @private @type { string | null } */ #addedDataName; // 방금 더한 사용자 데이터. (칸을 지은 뒤 이름을 바로 적게 고른다)

	/**
	 * @param { SceneDocument } document - 고치고 있는 씬.
	 * @param { SceneViewport } viewport - 씬 화면.
	 * @param { object } handlers - { execute (명령, 값), rename (번호표, 이름), chooseFile (갈래, 받을 함수), changeBrush (지형 붓의 값), readTerrainPicture (경로) => 그림의 주소 | null }.
	 */
	constructor(document, viewport, handlers) {
		this.#document = document;
		this.#viewport = viewport;
		this.#handlers = handlers;
		this.#bodyElement = createElement("div", "inspectorBody");
		this.#element = createElement("section", "panel inspectorPanel", { "aria-label": readViewerText("inspector") }, [this.#bodyElement]);
		this.#refreshList = [];
		this.#baseList = [];
		this.#foldedSet = new System.Set(DEFAULT_FOLDED_LIST);
		this.#structureKey = "";
		this.#tintTable = new System.Map();
		this.#eulerCache = { key: "", euler: [0, 0, 0] };
		this.#isScaleLinked = true;
		this.#addedDataName = null;
	}

	getElement() {
		return this.#element;
	}

	//==============================================================================
	// 문서와 고른 것에 맞추기. (짜임이 달라졌을 때만 칸을 다시 짓는다)
	//==============================================================================
	refresh(isForced = false) {
		if (this.#document.getScene() === null) {
			return;
		}
		const structureKey = this.#readStructureKey();
		if (isForced || structureKey !== this.#structureKey) {
			this.#structureKey = structureKey;
			const scrollTop = this.#bodyElement.scrollTop;
			this.#refreshList = [];
			this.#bodyElement.replaceChildren();
			this.#build();
			this.#bodyElement.scrollTop = scrollTop;
		}
		this.#refreshList.forEach((refresh) => refresh());
	}

	#readStructureKey() {
		const data = this.#document.getData();
		return this.#document.getSelection().slice(0, 400).map((id) => {
			const { kind, key } = parseId(id);
			if (kind === "object") {
				const object = this.#document.getLayout().findObject(key);
				if (object === null) {
					return "";
				}
				const modelKey = object.model !== undefined ? `${object.model} ${this.#findModel(key) !== null}` : "";
				const prefabKey = object.prefab !== undefined ? `${object.prefab} ${this.#document.hasMissingFile(object)}` : "";
				const terrainKey = object.terrain !== undefined ? `${this.#readTerrainLayers(object).length} ${this.#viewport.getTool("terrain").getSettings().layerIndex} ${this.#document.readTerrainData(key) !== null} ${object.terrain.materialType}` : "";
				return `${id} ${modelKey} ${prefabKey} ${terrainKey} ${object.mesh !== undefined ? object.mesh.type : ""} ${object.material} ${System.JSON.stringify(System.Object.keys(object.userData !== undefined ? object.userData : {}))}`;
			}
			if (kind === "material") {
				const material = readList(data, "materials").find((entry) => entry.name === key);
				return `${id} ${material !== undefined ? material.type : ""}`;
			}
			return id;
		}).join("\n");
	}

	#findModel(name) {
		const sceneObject = this.#document.getScene().findObject(name);
		return sceneObject !== null ? sceneObject.getModel() : null;
	}

	//==============================================================================
	// 고른 것에 맞는 칸 짓기.
	//==============================================================================
	#build() {
		const data = this.#document.getData();
		const selection = this.#document.getSelection();
		if (selection.length === 0) {
			this.#buildScene();
			return;
		}
		const kind = parseId(selection[selection.length - 1]).kind;
		const idList = selection.filter((id) => parseId(id).kind === kind);
		const keyList = idList.map((id) => parseId(id).key);
		switch (kind) {
			case "object": {
				this.#baseList = keyList.map((name) => ["objects", { name: name }]);
				this.#buildObject(keyList);
				return;
			}
			case "material": {
				this.#baseList = keyList.map((name) => ["materials", { name: name }]);
				this.#buildHeader("material", keyList, idList);
				this.#buildMaterialRows(this.#addSection("material"), keyList, true);
				return;
			}
			case "light": {
				this.#baseList = keyList.map((index) => ["light", "pointLights", System.Number(index)]);
				this.#buildLight(keyList, idList);
				return;
			}
			case "camera": {
				this.#baseList = keyList.map((name) => ["cameras", { name: name }]);
				this.#buildCamera(keyList, idList);
				return;
			}
			case "probe": {
				this.#baseList = keyList.map((index) => ["reflectionProbes", System.Number(index)]);
				this.#buildHeader("probe", keyList.map((index) => readValue(data, ["reflectionProbes", System.Number(index), "name"])), idList);
				this.#buildProbe();
				return;
			}
			default: {
				this.#baseList = [[]];
				this.#buildHeader("sun", [readViewerText("sun")], idList);
				this.#buildSunRows(this.#addSection("sun"));
				this.#buildAmbientRows(this.#addSection("ambientLight"));
			}
		}
	}

	//==============================================================================
	// 맨 위의 이름.
	//==============================================================================
	#buildHeader(iconName, nameList, idList, detail = "") {
		const isSingle = idList.length === 1;
		const isNamed = isSingle && ["object", "camera", "material", "probe"].includes(parseId(idList[0]).kind);
		const header = createElement("div", "inspectorHeader", {}, [createIcon(iconName, 18)]);
		if (isNamed) {
			const input = createElement("input", "nameInput", { type: "text", spellcheck: "false", "aria-label": readViewerText("name") });
			input.value = nameList[0] !== undefined ? nameList[0] : "";
			input.addEventListener("keydown", (keyboardEvent) => {
				if (!keyboardEvent.ctrlKey && !keyboardEvent.metaKey) { // 저장과 열기는 칸에 적는 중에도 듣는다.
					keyboardEvent.stopPropagation();
				}
				if (keyboardEvent.key === "Enter") {
					input.blur();
				}
				else if (keyboardEvent.key === "Escape") {
					input.value = nameList[0];
					input.blur();
				}
			});
			input.addEventListener("blur", () => {
				if (input.value.trim() !== "" && input.value !== nameList[0]) {
					this.#handlers.rename(idList[0], input.value);
				}
			});
			header.appendChild(input);
		}
		else {
			header.appendChild(createElement("div", "nameText", { text: isSingle ? nameList[0] : readViewerText("selectedCount", [idList.length]) }));
		}
		this.#bodyElement.appendChild(header);
		if (detail !== "") {
			this.#bodyElement.appendChild(createElement("div", "inspectorDetail", { text: detail }));
		}
		return header;
	}

	//==============================================================================
	// 접는 묶음 하나.
	//==============================================================================
	#addSection(textName, isShown = null) {
		const body = createElement("div", "sectionBody");
		const button = createElement("button", "sectionHeader", { type: "button" }, [createIcon("chevron", 12), createElement("span", "", { text: readViewerText(textName) })]);
		const section = createElement("div", "section", { "data-section": textName }, [button, body]);
		const show = () => {
			const isFolded = this.#foldedSet.has(textName);
			section.classList.toggle("isFolded", isFolded);
			button.setAttribute("aria-expanded", String(!isFolded));
		};
		button.addEventListener("click", () => {
			if (this.#foldedSet.has(textName)) {
				this.#foldedSet.delete(textName);
			}
			else {
				this.#foldedSet.add(textName);
			}
			show();
		});
		show();
		this.#bodyElement.appendChild(section);
		if (isShown !== null) {
			this.#refreshList.push(this.#bind(() => {
				section.hidden = !isShown();
			}));
		}
		return body;
	}

	//==============================================================================
	// 한 줄. (이름, 칸, 처음 값으로)
	//==============================================================================
	/**
	 * @param { HTMLElement } parent - 묶음.
	 * @param { string } textName - 이름의 글.
	 * @param { Array<HTMLElement> } fieldList - 칸들.
	 * @param { object } options - { paths (처음 값을 볼 문서 경로), isShown, refresh, isWide }.
	 */
	#addRow(parent, textName, fieldList, options) {
		const resetButton = createButton({ icon: "reset", title: readViewerText("resetValue"), className: "resetButton", click: () => this.#resetValues(options.paths, textName) });
		const row = createElement("div", "row" + (options.isWide === true ? " isWide" : ""), { "data-row": textName }, [createElement("span", "rowLabel", { text: readViewerText(textName), title: readViewerText(textName) }), createElement("div", "rowField", {}, fieldList), options.paths !== undefined ? resetButton : null]);
		parent.appendChild(row);
		this.#refreshList.push(this.#bind(() => {
			const isShown = options.isShown === undefined || options.isShown();
			row.hidden = !isShown;
			if (!isShown) {
				return;
			}
			options.refresh();
			if (options.paths !== undefined) {
				row.classList.toggle("isChanged", options.paths.some((path) => this.#hasOriginal(path) && !isSameSceneValue(readValue(this.#document.getData(), path), this.#readOriginal(path))));
			}
		}));
		return row;
	}

	//==============================================================================
	// 열 때의 값. (그 뒤에 더한 물체면 처음 값)
	//==============================================================================
	#readOriginal(path) {
		const original = this.#document.getOriginalData();
		const base = typeof path[1] === "object" ? readValue(original, path.slice(0, 2)) : original;
		return base === undefined ? undefined : readValue(original, path);
	}

	//==============================================================================
	// 되돌릴 값이 있는지. (연 뒤에 더한 것은 자리, 돌림, 크기만 처음 값이 있다)
	//==============================================================================
	#hasOriginal(path) {
		return typeof path[1] !== "object" || TRANSFORM_KEY_LIST.includes(path[2]) || readValue(this.#document.getOriginalData(), path.slice(0, 2)) !== undefined;
	}

	#resetValues(paths, textName) {
		let data = this.#document.getData();
		for (const path of paths) {
			data = writeValue(data, path, this.#readOriginal(path));
		}
		this.#document.change(textName, data);
	}

	//==============================================================================
	// 고른 것들의 같은 칸. (값이 서로 다르면 null)
	//==============================================================================
	#readShared(path, defaultValue, convert = (value) => value) {
		const data = this.#document.getData();
		let shared = undefined;
		for (const base of this.#baseList) {
			const value = readValue(data, [...base, ...path]);
			const converted = convert(value !== undefined ? value : (typeof defaultValue === "function" ? defaultValue(base) : defaultValue));
			if (shared === undefined) {
				shared = converted;
			}
			else if (!isSameSceneValue(shared, converted)) {
				return null;
			}
		}
		return shared;
	}

	#composePaths(path) {
		return this.#baseList.map((base) => [...base, ...path]);
	}

	//==============================================================================
	// 이어 고치기와 한 번 고치기.
	//==============================================================================
	#preview(convert) {
		this.#document.beginInteraction();
		this.#document.preview(convert(this.#document.getData()));
	}

	#writeAll(data, path, value) {
		return this.#composePaths(path).reduce((result, fullPath) => writeValue(result, fullPath, value), data);
	}

	//==============================================================================
	// 숫자 한 줄.
	//==============================================================================
	/**
	 * @param { HTMLElement } parent - 묶음.
	 * @param { string } textName - 이름의 글.
	 * @param { Array<any> } path - 고른 것에서 본 경로.
	 * @param { object } options - { defaultValue, minimum, maximum, step, unit, ratio (보이는 값 = 문서의 값 x ratio), isLimited, isShown, digitCount }.
	 */
	#addNumber(parent, textName, path, options) {
		const ratio = options.ratio !== undefined ? options.ratio : 1;
		const field = new NumberField({
			...options, label: readViewerText(textName),
			input: this.#bind((value) => this.#preview((data) => this.#writeAll(data, path, ratio === 1 ? value : roundValue(value / ratio, 5)))),
			commit: () => this.#document.commitInteraction(textName),
		});
		return this.#addRow(parent, textName, [field.getElement()], {
			paths: this.#composePaths(path), isShown: options.isShown,
			refresh: () => {
				const value = this.#readShared(path, options.defaultValue);
				field.setValue(value === null ? null : value * ratio);
			},
		});
	}

	//==============================================================================
	// 켜고 끄는 한 줄. (켠 값과 끈 값을 정할 수 있다, 없으면 칸을 지운다)
	//==============================================================================
	#addToggle(parent, textName, path, options = {}) {
		const readIsOn = options.readIsOn !== undefined ? options.readIsOn : (value) => value === true;
		const field = new ToggleField({
			label: readViewerText(textName),
			change: this.#bind((isOn) => {
				const onValue = options.onValue !== undefined ? options.onValue : (options.isOnRemoved === true ? undefined : true);
				const data = this.#document.getData();
				this.#document.change(textName, options.write !== undefined ? options.write(data, isOn) : this.#writeAll(data, path, isOn ? onValue : options.offValue));
			}),
		});
		return this.#addRow(parent, textName, [field.getElement()], { paths: this.#composePaths(path), isShown: options.isShown, refresh: () => field.setValue(this.#readShared(path, undefined, readIsOn)) });
	}

	#addSelect(parent, textName, path, options) {
		const field = new SelectField({
			label: readViewerText(textName), readItems: options.readItems,
			change: this.#bind((value) => this.#document.change(textName, options.write !== undefined ? options.write(this.#document.getData(), value) : this.#writeAll(this.#document.getData(), path, value))),
		});
		return this.#addRow(parent, textName, [field.getElement()], { paths: this.#composePaths(path), isShown: options.isShown, refresh: () => field.setValue(options.read !== undefined ? options.read() : this.#readShared(path, options.defaultValue)) });
	}

	//==============================================================================
	// 색 한 줄. (넷째 칸(불투명도)이 있으면 그대로 둔다)
	//==============================================================================
	#addColor(parent, textName, path, options) {
		const compose = (current, color) => System.Array.isArray(current) && current.length === 4 ? [...color, current[3]] : (options.defaultValue.length === 4 ? [...color, options.defaultValue[3]] : color);
		const field = new ColorField({
			label: readViewerText(textName),
			input: this.#bind((color) => this.#preview((data) => {
				let result = this.#composePaths(path).reduce((next, fullPath) => writeValue(next, fullPath, compose(readValue(next, fullPath), color)), data);
				if (options.also !== undefined) {
					result = options.also(result, color);
				}
				return result;
			})),
			commit: () => this.#document.commitInteraction(textName),
		});
		return this.#addRow(parent, textName, [field.getElement()], { paths: this.#composePaths(path), isShown: options.isShown, refresh: () => field.setValue(this.#readShared(path, options.defaultValue)) });
	}

	//==============================================================================
	// X, Y, Z 한 줄.
	//==============================================================================
	#addVector(parent, textName, path, options) {
		const fieldList = AXIS_NAME_LIST.map((axisName, axis) => new NumberField({
			step: 0.01, digitCount: 4, ...options, mark: axisName, axis: axisName, label: `${readViewerText(textName)} ${axisName}`,
			input: this.#bind((value) => this.#preview((data) => this.#composePaths(path).reduce((next, fullPath) => {
				const written = readValue(next, fullPath);
				const current = written !== undefined ? written : options.defaultValue;
				return writeValue(next, fullPath, current.map((item, index) => index === axis ? value : item));
			}, data))),
			commit: () => this.#document.commitInteraction(textName),
		}));
		return this.#addRow(parent, textName, fieldList.map((field) => field.getElement()), {
			paths: this.#composePaths(path), isShown: options.isShown, isWide: true,
			refresh: () => fieldList.forEach((field, axis) => field.setValue(this.#readShared(path, options.defaultValue, (value) => value[axis]))),
		});
	}

	#addInfo(parent, textName, readText, isShown) {
		const element = createElement("span", "infoText");
		return this.#addRow(parent, textName, [element], {
			isShown: isShown,
			refresh: () => {
				const text = readText();
				if (element.textContent !== text) {
					element.textContent = text;
					element.title = text;
				}
			},
		});
	}

	#addButtons(parent, buttonList, isShown) {
		const row = createElement("div", "buttonRow", {}, buttonList.map((options) => createButton({ ...options, className: "small" })));
		parent.appendChild(row);
		if (isShown !== undefined) {
			this.#refreshList.push(this.#bind(() => {
				row.hidden = !isShown();
			}));
		}
		return row;
	}

	//==============================================================================
	// 물체.
	//==============================================================================
	#buildObject(nameList) {
		const layout = this.#document.getLayout();
		const objectList = nameList.map((name) => layout.findObject(name));
		const isAllMesh = objectList.every((object) => object.mesh !== undefined);
		const isAllModel = objectList.every((object) => object.model !== undefined);
		const isAllPrefab = objectList.every((object) => object.prefab !== undefined);
		const idList = nameList.map((name) => "object:" + name);
		const first = objectList[0];
		const isAllTerrain = objectList.every((object) => object.terrain !== undefined);
		const isSlot = first.isSlot === true && first.model === undefined && first.mesh === undefined && first.prefab === undefined && first.terrain === undefined;
		const detail = nameList.length > 1 ? "" : (isAllMesh ? readViewerText("mesh." + first.mesh.type) : (isAllModel ? first.model : (isAllPrefab ? readViewerText("prefab") : readViewerText(isAllTerrain ? "terrain" : (isSlot ? "slotEmpty" : "emptyObject")))));
		this.#buildHeader(isAllMesh ? "mesh" : (isAllModel ? "model" : (isAllPrefab ? "prefab" : (isAllTerrain ? "terrain" : "folder"))), nameList, idList, detail).classList.toggle("isPrefab", isAllPrefab);
		this.#buildTransform(this.#addSection("placement"), objectList.some((object) => object.terrain !== undefined));
		if (isAllTerrain) {
			this.#buildTerrain(nameList, objectList);
		}
		if (isAllMesh && objectList.every((object) => object.mesh.type === first.mesh.type)) {
			this.#buildMeshRows(this.#addSection("shape"), first.mesh.type);
		}
		if ((isAllModel || isSlot) && nameList.length === 1) {
			this.#buildModelRows(this.#addSection("model"), nameList[0], isSlot);
		}
		if (isAllPrefab) {
			this.#buildPrefabRows(this.#addSection("prefab"), nameList);
		}
		if (objectList.some((object) => object.mesh !== undefined || object.model !== undefined)) {
			this.#buildObjectMaterial(this.#addSection("material"), objectList, nameList);
			const drawing = this.#addSection("drawing");
			this.#addToggle(drawing, "castsShadow", ["drawOptions", "castsShadow"], { readIsOn: (value) => value !== false, isOnRemoved: true, offValue: false });
			this.#addToggle(drawing, "receivesShadow", ["drawOptions", "receivesShadow"], { readIsOn: (value) => value !== false, isOnRemoved: true, offValue: false });
			this.#addToggle(drawing, "hasScreenOutline", ["drawOptions", "hasScreenOutline"], { readIsOn: (value) => value !== false, isOnRemoved: true, offValue: false });
		}
		this.#buildDataRows(this.#addSection("tagAndData"));
	}

	//==============================================================================
	// 프리팹. (원본 파일과 든 것, 풀기)
	//==============================================================================
	#buildPrefabRows(parent, nameList) {
		const layout = this.#document.getLayout();
		const readObject = () => layout.findObject(nameList[0]);
		this.#addInfo(parent, "prefabFile", () => {
			const path = this.#readShared(["prefab"], "");
			return path !== null ? path : readViewerText("mixed");
		});
		if (nameList.length === 1) {
			if (this.#document.hasMissingFile(readObject())) {
				parent.appendChild(createElement("p", "notice", { text: readViewerText("prefabMissing", [readObject().prefab]) }));
			}
			this.#addInfo(parent, "prefabParts", () => {
				const sceneObject = this.#document.getScene().findObject(nameList[0]);
				return readViewerText("prefabPartCount", [sceneObject !== null ? sceneObject.getPrefabObjectList().length : 0, System.Math.round(this.#viewport.countTriangles(nameList[0])).toLocaleString("en")]);
			});
		}
		this.#addButtons(parent, [
			{ icon: "unlink", text: readViewerText("unpackPrefab"), title: readViewerText("unpackPrefabHint"), click: () => this.#handlers.execute("unpackPrefab") },
			{ icon: "search", text: readViewerText("findPrefabAsset"), click: () => this.#handlers.execute("findPrefabAsset", readObject().prefab) },
		]);
	}

	//==============================================================================
	// 게임이 읽는 태그와 사용자 데이터.
	//==============================================================================
	#buildDataRows(parent) {
		const tagField = createTextField(readViewerText("tag"), readViewerText("tagEmpty"), this.#bind((text) => {
			this.#document.change("tag", this.#writeAll(this.#document.getData(), ["tag"], text.trim() !== "" ? text.trim() : undefined));
			return true;
		}));
		this.#addRow(parent, "tag", [tagField.element], { paths: this.#composePaths(["tag"]), refresh: () => tagField.setValue(this.#readShared(["tag"], "")) });
		const readNameList = () => System.Array.from(new System.Set(this.#baseList.flatMap((base) => {
			const userData = readValue(this.#document.getData(), [...base, "userData"]);
			return userData !== undefined ? System.Object.keys(userData) : [];
		})));
		const nameList = readNameList();
		parent.appendChild(createElement("p", "notice", { text: readViewerText("userDataHint"), title: readViewerText("userDataHint") }));
		for (const name of nameList) {
			this.#addDataRow(parent, name, readNameList);
		}
		this.#addButtons(parent, [{ icon: "plus", text: readViewerText("addUserData"), click: this.#bind(() => {
			this.#addedDataName = new NameMaker(readNameList().map((name) => ({ name: name }))).make(readViewerText("userDataNewName"));
			this.#document.change("addUserData", this.#writeAll(this.#document.getData(), ["userData", this.#addedDataName], ""));
		}) }]);
	}

	#addDataRow(parent, name, readNameList) {
		const nameField = createTextField(readViewerText("userDataName"), "", this.#bind((text) => {
			const nextName = text.trim();
			if (nextName === "" || (nextName !== name && readNameList().includes(nextName))) {
				return false;
			}
			const data = this.#baseList.reduce((result, base) => {
				const userData = readValue(result, [...base, "userData"]);
				return userData !== undefined ? writeValue(result, [...base, "userData"], System.Object.fromEntries(System.Object.entries(userData).map(([key, value]) => [key === name ? nextName : key, value]))) : result;
			}, this.#document.getData());
			this.#document.change("userData", data);
			return true;
		}));
		const valueField = createTextField(`${readViewerText("userDataValue")} ${name}`, "", this.#bind((text) => {
			const value = parseDataText(text);
			if (value === null) {
				return false;
			}
			this.#document.change("userData", this.#writeAll(this.#document.getData(), ["userData", name], value));
			return true;
		}));
		nameField.setValue(name);
		const removeButton = createButton({ icon: "close", title: readViewerText("removeUserData"), click: this.#bind(() => this.#document.change("removeUserData", this.#writeAll(this.#document.getData(), ["userData", name], undefined))) });
		parent.appendChild(createElement("div", "dataRow", { "data-name": name }, [nameField.element, valueField.element, removeButton]));
		this.#refreshList.push(this.#bind(() => {
			const shared = this.#readShared(["userData", name], undefined, (value) => [value !== undefined ? composeDataText(value) : ""]);
			valueField.setValue(shared !== null ? shared[0] : null);
		}));
		if (name === this.#addedDataName) {
			this.#addedDataName = null;
			System.queueMicrotask(() => nameField.element.select());
		}
	}

	//==============================================================================
	// 자리, 돌림, 크기.
	//==============================================================================
	#buildTransform(parent, hasTerrain) {
		this.#addVector(parent, "position", ["position"], { defaultValue: [0, 0, 0] });
		if (hasTerrain) { // 지형은 옮기기만 한다.
			this.#addButtons(parent, [{ icon: "focus", text: readViewerText("frame"), title: readViewerText("frameHint"), click: () => this.#handlers.execute("fitModel") }]);
			return;
		}
		this.#buildRotationRow(parent);
		this.#buildScaleRow(parent);
		this.#addButtons(parent, [
			{ icon: "floor", text: readViewerText("dropToFloor"), title: readViewerText("dropToFloorHint"), click: () => this.#handlers.execute("dropToFloor") },
			{ icon: "focus", text: readViewerText("frame"), title: readViewerText("frameHint"), click: () => this.#handlers.execute("fitModel") },
		]);
	}

	#readEuler(base) {
		const quaternion = readValue(this.#document.getData(), [...base, "rotation"]);
		if (quaternion === undefined) {
			return [0, 0, 0];
		}
		const key = quaternion.join(",");
		if (this.#eulerCache.key !== key) {
			// 적은 각이 같은 돌림이면 적은 그대로 보인다. (180 도 같은 자리에서 다른 각의 짝으로 튀지 않게)
			const written = convertEulerToQuaternion(this.#eulerCache.euler);
			const dot = written.reduce((sum, value, index) => sum + value * quaternion[index], 0);
			this.#eulerCache = { key: key, euler: System.Math.abs(dot) > 0.9999999 ? this.#eulerCache.euler : convertQuaternionToEuler(quaternion) };
		}
		return this.#eulerCache.euler;
	}

	#buildRotationRow(parent) {
		const fieldList = AXIS_NAME_LIST.map((axisName, axis) => new NumberField({
			step: 0.5, digitCount: 2, mark: axisName, axis: axisName, label: `${readViewerText("rotationAngle")} ${axisName}`,
			input: (value) => this.#preview((data) => this.#baseList.reduce((next, base) => {
				const euler = [...this.#readEuler(base)];
				euler[axis] = value;
				const quaternion = roundVector(convertEulerToQuaternion(euler), ROTATION_DIGIT_COUNT);
				this.#eulerCache = { key: quaternion.join(","), euler: euler };
				return writeValue(next, [...base, "rotation"], quaternion);
			}, data)),
			commit: () => this.#document.commitInteraction("rotationAngle"),
		}));
		this.#addRow(parent, "rotationAngle", fieldList.map((field) => field.getElement()), {
			paths: this.#composePaths(["rotation"]), isWide: true,
			refresh: () => fieldList.forEach((field, axis) => {
				const valueList = this.#baseList.slice(0, 50).map((base) => this.#readEuler(base)[axis]);
				field.setValue(valueList.every((value) => value === valueList[0]) ? valueList[0] : null);
			}),
		});
	}

	#buildScaleRow(parent) {
		const linkButton = createButton({ icon: "link", title: readViewerText("linkScale"), className: "linkButton", isPressed: this.#isScaleLinked, click: () => {
			this.#isScaleLinked = !this.#isScaleLinked;
			linkButton.setAttribute("aria-pressed", String(this.#isScaleLinked));
		} });
		const fieldList = AXIS_NAME_LIST.map((axisName, axis) => new NumberField({
			step: 0.01, digitCount: 4, mark: axisName, axis: axisName, label: `${readViewerText("scale")} ${axisName}`,
			input: (value) => this.#preview((data) => this.#baseList.reduce((next, base) => {
				const written = readValue(next, [...base, "scale"]);
				const current = written !== undefined ? written : [1, 1, 1];
				const ratio = this.#isScaleLinked && current[axis] !== 0 ? value / current[axis] : 1;
				return writeValue(next, [...base, "scale"], current.map((item, index) => index === axis ? value : roundValue(item * ratio, 4)));
			}, data)),
			commit: () => this.#document.commitInteraction("scale"),
		}));
		this.#addRow(parent, "scale", [...fieldList.map((field) => field.getElement()), linkButton], {
			paths: this.#composePaths(["scale"]), isWide: true,
			refresh: () => fieldList.forEach((field, axis) => field.setValue(this.#readShared(["scale"], [1, 1, 1], (value) => value[axis]))),
		});
	}

	//==============================================================================
	// 기본 도형의 치수.
	//==============================================================================
	#buildMeshRows(parent, type) {
		this.#addSelect(parent, "meshType", ["mesh", "type"], {
			readItems: () => System.Object.keys(MESH_PARAMETER_TABLE).map((name) => ({ value: name, text: readViewerText("mesh." + name) })),
			write: (data, value) => this.#writeAll(data, ["mesh"], { type: value }),
		});
		const parameters = MESH_PARAMETER_TABLE[type];
		const nameList = System.Object.keys(parameters);
		for (const name of nameList.filter((entry) => !WHOLE_NUMBER_NAME_SET.has(entry))) {
			this.#addNumber(parent, "mesh." + name, ["mesh", name], { defaultValue: parameters[name], step: 0.01, digitCount: 3 });
		}
		const detailNameList = nameList.filter((entry) => WHOLE_NUMBER_NAME_SET.has(entry));
		for (const name of detailNameList) {
			this.#addNumber(parent, "mesh." + name, ["mesh", name], { defaultValue: parameters[name], minimum: name === "capSegments" || name === "segments" ? 1 : 3, maximum: 96, isLimited: true, step: 1 });
		}
	}

	//==============================================================================
	// 모델과 애니메이션.
	//==============================================================================
	#buildModelRows(parent, name, isSlot) {
		const readObject = () => this.#document.getLayout().findObject(name);
		if (isSlot) {
			this.#addButtons(parent, [{ icon: "open", text: readViewerText("chooseModel"), click: () => this.#handlers.execute("replaceModel", name) }]);
			return;
		}
		const model = this.#findModel(name);
		if (model === null) {
			parent.appendChild(createElement("p", "notice", { text: readViewerText("modelMissing", [readObject().model]) }));
		}
		else {
			const sceneObject = this.#document.getScene().findObject(name);
			this.#addInfo(parent, "modelSize", () => {
				const bounds = sceneObject.getModelBounds();
				return bounds !== null ? readBoundsSize(bounds).map((value) => System.String(System.Number(value.toPrecision(3)))).join(" x ") : "";
			});
			this.#addInfo(parent, "modelParts", () => readViewerText("partsAndTriangles", [model.getDrawableList().length, System.Math.round(this.#viewport.countTriangles(name)).toLocaleString("en")]));
			const bytes = this.#document.getFileBytes(readObject().model);
			const credit = bytes !== null ? readModelCredit(bytes) : "";
			if (credit !== "") {
				parent.appendChild(createElement("p", "notice credit", { text: `${readViewerText("modelCredit")}: ${credit}` }));
			}
		}
		this.#addButtons(parent, [{ icon: "open", text: readViewerText("replaceModel"), click: () => this.#handlers.execute("replaceModel", name) }]);
		if (VRM_FILE_PATTERN.test(readObject().model)) {
			this.#addToggle(parent, "isMtoonFollowed", ["isMtoonFollowed"]);
		}
		this.#addToggle(parent, "isFitted", ["fit"], { readIsOn: (value) => value !== undefined, onValue: { size: 1.8, axis: "largest" } });
		this.#addNumber(parent, "fitSize", ["fit", "size"], { defaultValue: 1, minimum: 0.1, maximum: 5, step: 0.05, digitCount: 3, isShown: () => readObject() !== null && readObject().fit !== undefined });
		const clipList = model !== null ? model.getAnimationNameList() : [];
		if (clipList.length === 0) {
			return;
		}
		const hasAnimation = () => readObject() !== null && readObject().animation !== undefined;
		this.#addSelect(parent, "animation", ["animation"], {
			readItems: () => [{ value: "", text: readViewerText("restPose") }, ...clipList.map((clipName) => ({ value: clipName, text: clipName }))],
			read: () => hasAnimation() ? (readObject().animation.clip !== undefined ? readObject().animation.clip : clipList[0]) : "",
			write: (data, clipName) => {
				if (clipName === "") {
					return this.#writeAll(data, ["animation"], undefined);
				}
				const { time, ...rest } = hasAnimation() ? readObject().animation : {};
				return this.#writeAll(data, ["animation"], { ...rest, clip: clipName });
			},
		});
		this.#addToggle(parent, "isPlaying", ["animation", "isPlaying"], { readIsOn: (value) => value !== false, isShown: hasAnimation, write: (data, isOn) => this.#handlers.writePlaying(data, name, isOn) });
		this.#addNumber(parent, "timeScale", ["animation", "timeScale"], { defaultValue: 1, minimum: 0, maximum: 3, step: 0.05, isShown: hasAnimation });
	}

	//==============================================================================
	// 물체의 재질. (고르고, 따로 쓰고, 그 자리에서 고친다)
	//==============================================================================
	#buildObjectMaterial(parent, objectList, nameList) {
		this.#addSelect(parent, "materialName", ["material"], {
			readItems: () => [{ value: "", text: readViewerText(objectList.every((object) => object.model !== undefined) ? "modelMaterial" : "engineMaterial") }, ...readList(this.#document.getData(), "materials").map((material) => ({ value: material.name, text: material.name }))],
			read: () => this.#readShared(["material"], ""),
			write: (data, value) => this.#writeAll(data, ["material"], value !== "" ? value : undefined),
		});
		const readName = () => this.#readShared(["material"], "");
		this.#addButtons(parent, [
			{ icon: "plus", text: readViewerText("newMaterial"), click: () => this.#handlers.execute("newMaterial", nameList) },
			{ icon: "duplicate", text: readViewerText("separateMaterial"), title: readViewerText("separateMaterialHint"), click: () => this.#handlers.execute("separateMaterial", nameList) },
		]);
		const materialName = readName();
		if (materialName === null || materialName === "" || readValue(this.#document.getData(), ["materials", { name: materialName }]) === undefined) {
			return;
		}
		const users = createElement("p", "notice");
		parent.appendChild(users);
		this.#refreshList.push(this.#bind(() => {
			const userCount = countMaterialUsers(this.#document.getData(), materialName);
			users.hidden = userCount <= nameList.length;
			users.textContent = readViewerText("sharedMaterial", [userCount]);
		}));
		this.#withBase([["materials", { name: materialName }]], () => this.#buildMaterialRows(parent, [materialName], false));
	}

	//==============================================================================
	// 다른 것을 가리키는 칸 짓기. (물체의 칸 사이에 재질의 칸)
	//==============================================================================
	#withBase(baseList, build) {
		const outerBaseList = this.#baseList;
		this.#baseList = baseList;
		try {
			return build();
		}
		finally {
			this.#baseList = outerBaseList;
		}
	}

	//==============================================================================
	// 칸을 지을 때 가리키던 것을 쥐어 두기. (나중에 불려도 그때의 것에 쓴다)
	//==============================================================================
	#bind(action) {
		const baseList = this.#baseList;
		return (...parameters) => this.#withBase(baseList, () => action(...parameters));
	}

	#buildMaterialRows(parent, nameList, isWhole) {
		const read = (name) => readValue(this.#document.getData(), [...this.#baseList[0], name]);
		const type = read("type") !== undefined ? read("type") : "lit";
		if (nameList.length > 1 && !nameList.every((name) => readValue(this.#document.getData(), ["materials", { name: name }, "type"]) === type)) {
			return;
		}
		if (isWhole || type !== "skin") {
			this.#addSelect(parent, "materialType", ["type"], {
				readItems: () => MATERIAL_TYPE_LIST.map((name) => ({ value: name, text: readViewerText("materialType." + name) })),
				defaultValue: "lit", write: (data, value) => this.#convertMaterials(data, value),
			});
		}
		if (type === "toon") {
			this.#addColor(parent, "baseColor", ["tintColor"], { defaultValue: [1, 1, 1, 1] });
			this.#addNumber(parent, "shadeOffset", ["shadeOffset"], { defaultValue: 0, minimum: -1, maximum: 1 });
			this.#addNumber(parent, "specularScale", ["specularScale"], { defaultValue: 1, minimum: 0, maximum: 2 });
			this.#addNumber(parent, "rimScale", ["rimScale"], { defaultValue: 1, minimum: 0, maximum: 2 });
		}
		else {
			this.#addColor(parent, "baseColor", ["baseColorFactor"], { defaultValue: [1, 1, 1] });
			if (type !== "unlit") {
				this.#addNumber(parent, "metallic", ["metallicFactor"], { defaultValue: 0, minimum: 0, maximum: 1 });
				this.#addNumber(parent, "roughness", ["roughnessFactor"], { defaultValue: 1, minimum: 0, maximum: 1 });
			}
			this.#buildEmissiveRows(parent);
			this.#addNumber(parent, "opacity", ["opacity"], { defaultValue: 1, minimum: 0, maximum: 1 });
		}
		const more = isWhole ? this.#addSection("materialMore") : parent;
		if (isWhole) {
			this.#addToggle(more, "isMaterialFollowed", ["isMaterialFollowed"]);
			this.#addSelect(more, "cullMode", ["cullMode"], { defaultValue: "back", readItems: () => ["back", "front", "off"].map((name) => ({ value: name, text: readViewerText("cullMode." + name) })) });
			this.#addNumber(more, "alphaCutoff", ["alphaCutoff"], { defaultValue: 0, minimum: 0, maximum: 1 });
		}
		this.#buildTextureRows(more, type, isWhole);
	}

	//==============================================================================
	// 재질의 갈래 바꾸기. (바탕색, 바탕 그림, 노멀 그림은 이어받는다)
	//==============================================================================
	#convertMaterials(data, type) {
		return this.#baseList.reduce((result, base) => {
			const material = readValue(result, base);
			const color = material.tintColor !== undefined ? material.tintColor : material.baseColorFactor;
			const next = { name: material.name, type: type };
			if (color !== undefined) {
				next[type === "toon" ? "tintColor" : "baseColorFactor"] = type === "toon" ? [color[0], color[1], color[2], color.length === 4 ? color[3] : 1] : color.slice(0, 3);
			}
			const keptNameList = ["isMaterialFollowed", "cullMode", "alphaCutoff", "blendMode", "baseColorTexture", "emissiveTexture", ...(type !== "unlit" ? ["normalTexture"] : []), ...(type === "lit" || type === "skin" ? ["metallicFactor", "roughnessFactor", "metallicRoughnessTexture", "occlusionTexture", "opacity"] : [])];
			for (const name of keptNameList) {
				if (material[name] !== undefined && !(type === "unlit" && name === "emissiveTexture")) {
					next[name] = material[name];
				}
			}
			return writeValue(result, base, next);
		}, data);
	}

	#buildEmissiveRows(parent) {
		this.#addLightColor(parent, "emissive", "emissiveIntensity", ["emissiveFactor"], () => [0, 0, 0], 10);
	}

	#buildTextureRows(parent, type, isWhole) {
		const nameList = type === "unlit" ? ["baseColorTexture"] : (type === "toon" ? ["baseColorTexture", "normalTexture"] : ["baseColorTexture", "normalTexture", "metallicRoughnessTexture", "occlusionTexture", "emissiveTexture"]);
		for (const name of nameList) {
			this.#addTexture(parent, name, isWhole ? () => true : (path) => name === "baseColorTexture" || path !== null);
		}
		this.#addNumber(parent, "normalScale", ["normalScale"], { defaultValue: 1, minimum: 0, maximum: 3, isShown: () => type !== "unlit" && this.#readShared(["normalTexture"], undefined) !== undefined });
	}

	//==============================================================================
	// 그림 파일 한 줄. (고르기와 빼기)
	//==============================================================================
	#addTexture(parent, name, isShown) {
		const readPath = () => {
			const value = this.#readShared([name], undefined);
			return value !== undefined && value !== null ? readTexturePath(value) : null;
		};
		const baseList = this.#baseList;
		const text = createElement("span", "fileText");
		const chooseButton = createElement("button", "fileField", { type: "button", onclick: () => this.#handlers.chooseFile("texture", (path) => {
			this.#document.change(name, baseList.reduce((data, base) => writeValue(data, [...base, name], path), this.#document.getData()));
		}) }, [createIcon("image", 14), text]);
		const clearButton = createButton({ icon: "close", title: readViewerText("removeTexture"), className: "clearButton", click: () => {
			this.#document.change(name, baseList.reduce((data, base) => writeValue(data, [...base, name], undefined), this.#document.getData()));
		} });
		this.#addRow(parent, name, [chooseButton, clearButton], {
			paths: this.#composePaths([name]), isShown: () => isShown(readPath()),
			refresh: () => {
				const path = readPath();
				text.textContent = path !== null ? path.slice(path.lastIndexOf("/") + 1) : readViewerText("chooseTexture");
				chooseButton.title = path !== null ? path : "";
				chooseButton.classList.toggle("isEmpty", path === null);
				clearButton.hidden = path === null;
			},
		});
	}

	//==============================================================================
	// 지형. (붓, 레이어, 재질)
	//==============================================================================
	#buildTerrain(nameList, objectList) {
		if (nameList.length === 1) {
			const terrainData = this.#document.readTerrainData(nameList[0]);
			if (terrainData !== null) {
				this.#buildBrushRows(this.#addSection("terrainBrush"), terrainData);
				this.#buildLayerRows(this.#addSection("terrainLayers"), nameList[0]);
			}
			else if (this.#document.hasMissingFile(objectList[0])) {
				this.#bodyElement.appendChild(createElement("p", "inspectorDetail", { text: readViewerText("terrainMissing", [objectList[0].terrain.file]) }));
			}
		}
		const material = this.#addSection("terrainMaterial");
		this.#addSelect(material, "materialType", ["terrain", "materialType"], { readItems: () => ["lit", "toon"].map((name) => ({ value: name, text: readViewerText("materialType." + name) })), defaultValue: "lit" });
		this.#addToggle(material, "isHeightBlended", ["terrain", "isHeightBlended"]);
		this.#addNumber(material, "heightTransition", ["terrain", "heightTransition"], { defaultValue: 0.2, minimum: 0, maximum: 1, isLimited: true, isShown: () => this.#readShared(["terrain", "isHeightBlended"], false) !== false });
		this.#addToggle(material, "isTriplanar", ["terrain", "isTriplanar"]);
		this.#addNumber(material, "triplanarSharpness", ["terrain", "triplanarSharpness"], { defaultValue: 4, minimum: 1, maximum: 16, isLimited: true, step: 0.1, isShown: () => this.#readShared(["terrain", "isTriplanar"], false) !== false });
		const drawing = this.#addSection("drawing");
		this.#addToggle(drawing, "castsShadow", ["drawOptions", "castsShadow"], { readIsOn: (value) => value !== false, isOnRemoved: true, offValue: false });
		this.#addToggle(drawing, "receivesShadow", ["drawOptions", "receivesShadow"], { readIsOn: (value) => value !== false, isOnRemoved: true, offValue: false });
		this.#addNumber(drawing, "pixelError", ["terrain", "pixelError"], { defaultValue: 5, minimum: 1, maximum: 50, isLimited: true, step: 0.5 });
		if (nameList.length === 1) {
			const info = this.#addSection("terrainInfo");
			const readData = () => this.#document.readTerrainData(nameList[0]);
			this.#addInfo(info, "terrainFile", () => this.#readShared(["terrain", "file"], ""));
			this.#addInfo(info, "terrainSize", () => readData() !== null ? `${roundValue(readData().getWidth(), 2)} x ${roundValue(readData().getDepth(), 2)} m` : "");
			this.#addInfo(info, "terrainResolution", () => readData() !== null ? `${readData().getResolution()} x ${readData().getResolution()}` : "");
		}
	}

	//==============================================================================
	// 붓의 갈래와 값. (갈래를 누르면 붓을 쥔다)
	//==============================================================================
	#buildBrushRows(parent, terrainData) {
		const readSettings = () => this.#viewport.getTool("terrain").getSettings();
		const readIsBrushing = () => this.#viewport.getToolName() === "terrain";
		const buttonList = TERRAIN_BRUSH_LIST.map((name, index) => createElement("button", "brushButton", { type: "button", "data-brush": name, title: `${readViewerText("brush." + name)} (${index + 1})`, onclick: () => this.#handlers.execute("brush." + name) }, [createIcon("brush" + name[0].toUpperCase() + name.slice(1), 20), createElement("span", "", { text: readViewerText("brush." + name) })]));
		parent.appendChild(createElement("div", "brushGrid", { role: "group", "aria-label": readViewerText("terrainBrush") }, buttonList));
		const hint = createElement("p", "notice");
		parent.appendChild(hint);
		this.#refreshList.push(() => {
			const { brush } = readSettings();
			buttonList.forEach((button) => setPressed(button, readIsBrushing() && button.getAttribute("data-brush") === brush));
			hint.textContent = readViewerText("brushHint." + brush);
		});
		const addSetting = (textName, name, options) => {
			const field = new NumberField({ ...options, label: readViewerText(textName), input: (value) => this.#handlers.changeBrush({ [name]: value }), commit: () => {} });
			this.#addRow(parent, textName, [field.getElement(), ...(options.extraList !== undefined ? options.extraList : [])], { isShown: options.isShown, refresh: () => field.setValue(readSettings()[name]) });
		};
		const halfSize = System.Math.max(terrainData.getWidth(), terrainData.getDepth()) / 2;
		addSetting("brushRadius", "radius", { minimum: BRUSH_RADIUS_RANGE[0], maximum: System.Math.min(halfSize, BRUSH_RADIUS_RANGE[1]), isLimited: true, step: 0.1, unit: "m" });
		addSetting("brushStrength", "strength", { minimum: 0.01, maximum: 1, isLimited: true, step: 0.01 });
		addSetting("brushFalloff", "falloff", { minimum: 0, maximum: 1, isLimited: true, step: 0.01 });
		addSetting("brushNoiseSize", "noiseSize", { minimum: 0.5, maximum: System.Math.min(halfSize, 100), isLimited: true, step: 0.1, unit: "m", isShown: () => readSettings().brush === "noise" });
		addSetting("brushLevelHeight", "levelHeight", {
			step: 0.05, digitCount: 2, unit: "m", isShown: () => readSettings().brush === "level" && readSettings().levelHeight !== null,
			extraList: [createButton({ icon: "close", title: readViewerText("clearLevelHeight"), className: "clearButton", click: () => this.#handlers.changeBrush({ levelHeight: null }) })],
		});
	}

	#readTerrainLayers(object) {
		return readLayerList(object, this.#document.readTerrainData(object.name));
	}

	//==============================================================================
	// 레이어의 목록과 고른 레이어의 값. (카드를 누르면 그 레이어로 칠한다)
	//==============================================================================
	#buildLayerRows(parent, terrainName) {
		const readLayers = () => {
			const object = this.#document.getLayout().findObject(terrainName);
			return object !== null && object.terrain !== undefined ? this.#readTerrainLayers(object) : [];
		};
		const layerCount = readLayers().length;
		const layerIndex = System.Math.min(this.#viewport.getTool("terrain").getSettings().layerIndex, layerCount - 1);
		const readName = (layer, index) => layer.name !== undefined && layer.name !== "" ? layer.name : readViewerText("layerUnnamed", [index + 1]);
		const cardList = System.Array.from({ length: layerCount }, (item, index) => createElement("button", "layerCard", { type: "button", "data-layer": String(index), onclick: () => {
			this.#handlers.changeBrush({ layerIndex: index });
			this.#handlers.execute("brush.paint");
		} }, [createElement("span", "layerPicture"), createElement("span", "layerName")]));
		const addButton = createElement("button", "layerCard isAdding", { type: "button", title: readViewerText("addLayer"), "aria-label": readViewerText("addLayer"), "data-popup-owner": true, onclick: () => {
			const add = (values) => this.#handlers.execute("addTerrainLayer", { name: terrainName, ...values });
			openMenu([
				...LAYER_PRESET_LIST.map((preset) => ({ text: readViewerText("terrainLayer." + preset), click: () => add({ preset: preset }) })), null,
				{ text: readViewerText("layerFromFile"), icon: "image", click: () => this.#handlers.chooseFile("texture", (path) => add({ path: path })) },
			], addButton.getBoundingClientRect());
		} }, [createElement("span", "layerPicture", {}, [createIcon("plus", 18)]), createElement("span", "layerName", { text: readViewerText("addLayer") })]);
		addButton.disabled = layerCount >= TERRAIN_LAYER_LIMIT;
		parent.appendChild(createElement("div", "terrainLayers", { role: "group", "aria-label": readViewerText("terrainLayers") }, [...cardList, addButton]));
		parent.appendChild(createElement("p", "notice", { text: readViewerText("terrainLayerHint") }));
		this.#refreshList.push(() => readLayers().slice(0, layerCount).forEach((layer, index) => {
			const card = cardList[index];
			const [picture, name] = card.children;
			const path = readLayerTexturePath(layer, "baseColorTexture");
			const address = path !== null ? this.#handlers.readTerrainPicture(path) : null;
			const key = `${address} ${layer.color}`;
			if (card.pictureKey !== key) {
				card.pictureKey = key;
				picture.style.backgroundColor = composeHexText(layer.color !== undefined ? layer.color : [1, 1, 1]);
				picture.style.backgroundImage = address !== null ? `url(${address})` : "none";
			}
			name.textContent = readName(layer, index);
			card.title = readName(layer, index);
			setPressed(card, index === layerIndex);
		}));
		if (layerIndex < 0) {
			return;
		}
		this.#withBase([["objects", { name: terrainName }, "terrain", "layers", layerIndex]], () => {
			const nameField = createTextField(readViewerText("layerName"), readViewerText("layerUnnamed", [layerIndex + 1]), this.#bind((text) => {
				this.#document.change("layerName", this.#writeAll(this.#document.getData(), ["name"], text.trim() !== "" ? text.trim() : undefined));
				return true;
			}));
			const removeButton = createButton({ icon: "trash", title: readViewerText("removeLayer"), className: "removeLayer", click: () => this.#handlers.execute("removeTerrainLayer", { name: terrainName, index: layerIndex }) });
			removeButton.disabled = layerCount < 2;
			this.#addRow(parent, "layerName", [nameField.element, removeButton], { refresh: () => nameField.setValue(this.#readShared(["name"], "")) });
			this.#addNumber(parent, "tileSize", ["tileSize"], { defaultValue: 4, step: 0.05, digitCount: 2, unit: "m" });
			this.#addColor(parent, "color", ["color"], { defaultValue: [1, 1, 1] });
			this.#addNumber(parent, "roughness", ["roughness"], { defaultValue: 1, minimum: 0, maximum: 1, isLimited: true });
			this.#addNumber(parent, "metallic", ["metallic"], { defaultValue: 0, minimum: 0, maximum: 1, isLimited: true });
			this.#addTexture(parent, "baseColorTexture", () => true);
			this.#addTexture(parent, "normalTexture", () => true);
			this.#addNumber(parent, "normalScale", ["normalScale"], { defaultValue: 1, minimum: 0, maximum: 3, isShown: () => this.#readShared(["normalTexture"], undefined) !== undefined });
			this.#addTexture(parent, "heightTexture", () => true);
			this.#addTexture(parent, "occlusionRoughnessTexture", () => true);
		});
	}

	//==============================================================================
	// 빛깔과 세기 두 줄. (문서에는 곱한 색 하나로 적는다)
	//==============================================================================
	#addLightColor(parent, colorTextName, intensityTextName, path, readDefault, maximumIntensity) {
		const fullPath = this.#composePaths(path)[0];
		const key = System.JSON.stringify(fullPath);
		const read = () => {
			const written = readValue(this.#document.getData(), fullPath);
			return splitLightColor(written !== undefined ? written : readDefault(), this.#tintTable.get(key));
		};
		const write = this.#bind((values) => this.#preview((data) => {
			const lightColor = { ...read(), ...values };
			this.#tintTable.set(key, lightColor.tint);
			return this.#composePaths(path).reduce((result, eachPath) => writeValue(result, eachPath, lightColor.tint.map((value) => roundValue(value * lightColor.intensity, 4))), data);
		}));
		const colorField = new ColorField({
			label: readViewerText(colorTextName), commit: () => this.#document.commitInteraction(colorTextName),
			// 꺼진 빛의 색을 고르면 켜지게 한다.
			input: (tint) => write(read().intensity === 0 ? { tint: tint, intensity: 1 } : { tint: tint }),
		});
		this.#addRow(parent, colorTextName, [colorField.getElement()], { paths: this.#composePaths(path), refresh: () => colorField.setValue(read().tint) });
		const numberField = new NumberField({
			label: readViewerText(intensityTextName), minimum: 0, maximum: maximumIntensity, step: 0.01, digitCount: 3,
			input: (intensity) => write({ intensity: intensity }), commit: () => this.#document.commitInteraction(intensityTextName),
		});
		this.#addRow(parent, intensityTextName, [numberField.getElement()], { paths: this.#composePaths(path), refresh: () => numberField.setValue(read().intensity) });
	}

	//==============================================================================
	// 점광과 스포트라이트.
	//==============================================================================
	#buildLight(keyList, idList) {
		const light = readValue(this.#document.getData(), this.#baseList[0]);
		const isSpot = isSpotLight(light);
		this.#buildHeader(isSpot ? "spot" : "light", [`${readViewerText(isSpot ? "spotLight" : "pointLight")} ${System.Number(keyList[0]) + 1}`], idList, readViewerText("lightNameNotice"));
		const parent = this.#addSection("light");
		const isAnySpot = () => this.#readShared([], undefined, (value) => value !== undefined && isSpotLight(value)) === true;
		this.#addSelect(parent, "lightType", ["direction"], {
			readItems: () => [{ value: false, text: readViewerText("pointLight") }, { value: true, text: readViewerText("spotLight") }],
			read: isAnySpot,
			write: (data, isNextSpot) => this.#baseList.reduce((result, base) => {
				const { direction, innerConeAngle, outerConeAngle, ...rest } = readValue(result, base);
				return writeValue(result, base, isNextSpot ? { ...rest, direction: [0, -1, 0], innerConeAngle: 0.35, outerConeAngle: 0.6 } : rest);
			}, data),
		});
		this.#addColor(parent, "color", ["color"], { defaultValue: [1, 1, 1] });
		this.#addNumber(parent, "intensity", ["intensity"], { defaultValue: 1, minimum: 0, maximum: 30, step: 0.05 });
		this.#addNumber(parent, "lightRange", ["range"], { defaultValue: 0, minimum: 0, maximum: 30, step: 0.1 });
		this.#addNumber(parent, "innerConeAngle", ["innerConeAngle"], { defaultValue: 0, minimum: 0, maximum: 89, step: 1, digitCount: 1, ratio: DEGREES_PER_RADIAN, isShown: isAnySpot });
		this.#addNumber(parent, "outerConeAngle", ["outerConeAngle"], { defaultValue: 0.6, minimum: 1, maximum: 89, step: 1, digitCount: 1, ratio: DEGREES_PER_RADIAN, isShown: isAnySpot });
		this.#addToggle(parent, "castsShadow", ["castsShadow"], { isShown: isAnySpot });
		const placement = this.#addSection("placement");
		this.#addVector(placement, "position", ["position"], { defaultValue: [0, 0, 0] });
		this.#addVector(placement, "lightDirection", ["direction"], { defaultValue: [0, -1, 0], isShown: isAnySpot });
	}

	//==============================================================================
	// 카메라.
	//==============================================================================
	#buildCamera(nameList, idList) {
		this.#buildHeader("camera", nameList, idList);
		if (nameList.length === 1) {
			const name = nameList[0];
			this.#addButtons(this.#bodyElement, [
				{ icon: "eye", text: readViewerText("lookThrough"), title: readViewerText("lookThroughHint"), click: () => this.#handlers.execute("lookThrough", name) },
				{ icon: "focus", text: readViewerText("matchView"), title: readViewerText("matchViewHint"), click: () => this.#handlers.execute("matchView", name) },
			]);
			const parent = this.#addSection("camera");
			const readActiveName = () => {
				const data = this.#document.getData();
				return data.activeCamera !== undefined ? data.activeCamera : (readList(data, "cameras").length > 0 ? readList(data, "cameras")[0].name : null);
			};
			const field = new ToggleField({ label: readViewerText("isActiveCamera"), change: (isOn) => isOn && this.#document.change("isActiveCamera", { ...this.#document.getData(), activeCamera: name }) });
			this.#addRow(parent, "isActiveCamera", [field.getElement()], { refresh: () => field.setValue(readActiveName() === name) });
			this.#buildCameraRows(parent, name);
			const clip = this.#addSection("cameraClip");
			this.#addNumber(clip, "nearDistance", ["nearDistance"], { defaultValue: 0.1, step: 0.01, digitCount: 4 });
			this.#addNumber(clip, "farDistance", ["farDistance"], { defaultValue: 1000, step: 1, digitCount: 3 });
		}
		const placement = this.#addSection("placement");
		this.#addVector(placement, "eyePosition", ["eyePosition"], { defaultValue: [0, 0, 5] });
		this.#addVector(placement, "targetPosition", ["targetPosition"], { defaultValue: [0, 0, 0] });
	}

	//==============================================================================
	// 카메라의 시야. (씬 설정에서도 같은 칸)
	//==============================================================================
	#buildCameraRows(parent, name) {
		const read = (settingName) => readValue(this.#document.getData(), ["cameras", { name: name }, settingName]);
		const isOrthographic = () => read("isOrthographic") === true;
		this.#addNumber(parent, "fieldOfView", ["fieldOfView"], { defaultValue: 0.8, minimum: 5, maximum: 110, isLimited: true, step: 1, digitCount: 2, ratio: DEGREES_PER_RADIAN, unit: "°", isShown: () => !isOrthographic() });
		this.#addToggle(parent, "isOrthographic", ["isOrthographic"], {
			write: (data, isOn) => {
				const camera = readValue(data, ["cameras", { name: name }]);
				if (!isOn) {
					const { isOrthographic: removed, orthographicHeight, ...rest } = camera;
					return writeValue(data, ["cameras", { name: name }], rest);
				}
				// 바꿔도 보이는 크기가 그대로이게 높이를 셈한다.
				const view = readCameraView(camera, this.#viewport.readBounds);
				const distance = System.Math.hypot(...view.eye.map((value, axis) => value - view.target[axis]));
				return writeValue(data, ["cameras", { name: name }], { ...camera, isOrthographic: true, orthographicHeight: roundValue(2 * distance * System.Math.tan((camera.fieldOfView !== undefined ? camera.fieldOfView : 0.8) * 0.5), 4) });
			},
		});
		this.#addNumber(parent, "orthographicHeight", ["orthographicHeight"], { defaultValue: 10, step: 0.05, digitCount: 3, isShown: isOrthographic });
		this.#addToggle(parent, "isCameraFitted", ["fit"], {
			readIsOn: (value) => value !== undefined, write: (data, isOn) => this.#handlers.writeCameraFit(data, name, isOn),
		});
	}

	//==============================================================================
	// 반사 프로브.
	//==============================================================================
	#buildProbe() {
		const parent = this.#addSection("placement");
		this.#addVector(parent, "position", ["position"], { defaultValue: [0, 0, 0] });
		this.#addVector(parent, "probeMinimum", ["minimum"], { defaultValue: [-1, -1, -1] });
		this.#addVector(parent, "probeMaximum", ["maximum"], { defaultValue: [1, 1, 1] });
		const reflection = this.#addSection("reflection");
		this.#addNumber(reflection, "intensity", ["intensity"], { defaultValue: 1, minimum: 0, maximum: 3 });
		this.#addNumber(reflection, "blendDistance", ["blendDistance"], { defaultValue: 0, minimum: 0, maximum: 5 });
		this.#addToggle(reflection, "isBoxProjected", ["isBoxProjected"]);
	}

	//==============================================================================
	// 씬 전체의 설정.
	//==============================================================================
	#buildScene() {
		this.#baseList = [[]];
		const nameList = readList(this.#document.getData(), "cameras").map((camera) => camera.name);
		const header = createElement("div", "inspectorHeader", {}, [createIcon("settings", 18), createElement("div", "nameText", { text: readViewerText("sceneSettings") })]);
		this.#bodyElement.append(header);
		this.#buildSunRows(this.#addSection("sun"));
		this.#buildAmbientRows(this.#addSection("ambientLight"));
		this.#buildEnvironmentRows(this.#addSection("environment"));
		if (nameList.length > 0) {
			this.#buildSceneCamera(this.#addSection("camera"));
		}
		this.#buildPostProcessRows(this.#addSection("postProcess"));
		this.#buildOutlineRows(this.#addSection("outline"));
	}

	#buildSceneCamera(parent) {
		const data = this.#document.getData();
		const readNames = () => readList(this.#document.getData(), "cameras").map((camera) => camera.name);
		const activeName = data.activeCamera !== undefined && readNames().includes(data.activeCamera) ? data.activeCamera : readNames()[0];
		this.#addSelect(parent, "activeCamera", ["activeCamera"], {
			defaultValue: activeName, readItems: () => readNames().map((name) => ({ value: name, text: name })),
			write: (current, value) => {
				System.queueMicrotask(() => this.refresh(true));
				return { ...current, activeCamera: value };
			},
		});
		this.#withBase([["cameras", { name: activeName }]], () => this.#buildCameraRows(parent, activeName));
	}

	#readLightEnvironment() {
		return this.#document.getScene().getRenderer().getLightSet().getLightEnvironment();
	}

	//==============================================================================
	// 해와 그림자.
	//==============================================================================
	#buildSunRows(parent) {
		const path = ["light", "sunDirection"];
		const readAngles = () => {
			const written = readValue(this.#document.getData(), path);
			const direction = written !== undefined ? written : System.Array.from(this.#readLightEnvironment().getSunDirection());
			const length = System.Math.max(System.Math.hypot(...direction), 0.000001);
			return { azimuth: roundValue(System.Math.atan2(-direction[0], -direction[2]) * DEGREES_PER_RADIAN, 1), elevation: roundValue(System.Math.asin(clampValue(-direction[1] / length, -1, 1)) * DEGREES_PER_RADIAN, 1) };
		};
		const write = (angles) => this.#preview((data) => {
			const next = { ...readAngles(), ...angles };
			const azimuth = next.azimuth / DEGREES_PER_RADIAN;
			const elevation = System.Math.min(next.elevation, 89.9) / DEGREES_PER_RADIAN;
			const horizontal = System.Math.cos(elevation);
			return writeValue(data, path, [-System.Math.sin(azimuth) * horizontal, -System.Math.sin(elevation), -System.Math.cos(azimuth) * horizontal].map((value) => roundValue(value, 5)));
		});
		const commit = () => this.#document.commitInteraction("sunDirection");
		const sunField = new SunField({ label: readViewerText("sunDirectionHint"), input: (azimuth, elevation) => write({ azimuth: azimuth, elevation: elevation }), commit: commit });
		const azimuthField = new NumberField({ label: readViewerText("azimuth"), mark: readViewerText("azimuth"), minimum: -180, maximum: 180, step: 1, unit: "°", input: (value) => write({ azimuth: value }), commit: commit });
		const elevationField = new NumberField({ label: readViewerText("elevation"), mark: readViewerText("elevation"), minimum: -10, maximum: 90, isLimited: true, step: 1, unit: "°", input: (value) => write({ elevation: value }), commit: commit });
		this.#addRow(parent, "sunDirection", [sunField.getElement(), createElement("div", "sunAngles", {}, [azimuthField.getElement(), elevationField.getElement()])], {
			paths: [path], isWide: true,
			refresh: () => {
				const angles = readAngles();
				sunField.setValue(angles.azimuth, angles.elevation);
				azimuthField.setValue(angles.azimuth);
				elevationField.setValue(angles.elevation);
			},
		});
		this.#withBase([[]], () => {
			this.#addLightColor(parent, "sunColor", "sunIntensity", ["light", "sunColor"], () => System.Array.from(this.#readLightEnvironment().getSunColor()), 10);
			const isShadowed = () => {
				const shadow = this.#document.getData().shadow;
				return shadow !== undefined && shadow !== null && shadow.isEnabled !== false;
			};
			this.#addToggle(parent, "hasShadow", ["shadow"], {
				readIsOn: isShadowed,
				write: (data, isOn) => isOn && (data.shadow === undefined || data.shadow === null) ? { ...data, shadow: {} } : writeValue(data, ["shadow", "isEnabled"], isOn ? undefined : false),
			});
			this.#addNumber(parent, "shadowStrength", ["shadow", "strength"], { defaultValue: 0.6, minimum: 0, maximum: 1, isShown: isShadowed });
			this.#addSelect(parent, "shadowFilter", ["shadow", "filter"], { defaultValue: ShadowFilter.pcf3x3, isShown: isShadowed, readItems: () => System.Object.values(ShadowFilter).map((name) => ({ value: name, text: readNamedText("shadowFilter", name) })) });
		});
	}

	#buildAmbientRows(parent) {
		this.#addLightColor(parent, "skyColor", "skyIntensity", ["light", "skyColor"], () => System.Array.from(this.#readLightEnvironment().getSkyColor()), 3);
		this.#addLightColor(parent, "groundColor", "groundIntensity", ["light", "groundColor"], () => System.Array.from(this.#readLightEnvironment().getGroundColor()), 3);
		this.#addLightColor(parent, "fillColor", "fillIntensity", ["light", "fillColor"], () => System.Array.from(this.#readLightEnvironment().getFillLight().color), 5);
	}

	//==============================================================================
	// 환경과 배경.
	//==============================================================================
	#buildEnvironmentRows(parent) {
		const readSettings = () => {
			const environment = this.#document.getData().environment;
			return environment !== undefined && environment !== null ? environment : {};
		};
		const readKind = () => {
			const settings = readSettings();
			return settings.file !== undefined || settings.faceFiles !== undefined ? EnvironmentKind.file : (settings.sky !== undefined ? EnvironmentKind.sky : EnvironmentKind.none);
		};
		const isLit = () => readKind() !== EnvironmentKind.none;
		const isSkyShown = () => isLit() && readSettings().isSkyVisible === true;
		this.#addSelect(parent, "environmentKind", ["environment"], {
			readItems: () => System.Object.values(EnvironmentKind).map((name) => ({ value: name, text: readViewerText(name) })),
			read: readKind,
			write: (data, kind) => {
				const { file, faceFiles, sky, ...rest } = readSettings();
				if (kind === EnvironmentKind.file) {
					this.#handlers.chooseFile("environment", (path) => this.#document.change("environment", { ...this.#document.getData(), environment: { ...rest, file: path, isSkyVisible: true } }));
					return data;
				}
				return { ...data, environment: kind === EnvironmentKind.sky ? { ...rest, sky: sky !== undefined ? sky : {}, isSkyVisible: rest.isSkyVisible !== undefined ? rest.isSkyVisible : true } : rest };
			},
		});
		this.#addInfo(parent, "environmentFileName", () => readSettings().file, () => readSettings().file !== undefined);
		this.#addColor(parent, "zenithColor", ["environment", "sky", "zenithColor"], { defaultValue: [0.2, 0.42, 0.78], isShown: () => readKind() === EnvironmentKind.sky });
		this.#addColor(parent, "horizonColor", ["environment", "sky", "horizonColor"], { defaultValue: [0.7, 0.84, 0.95], isShown: () => readKind() === EnvironmentKind.sky });
		this.#addNumber(parent, "exposure", ["environment", "exposure"], { defaultValue: 1, minimum: 0, maximum: 4, isShown: isLit });
		this.#addNumber(parent, "rotation", ["environment", "rotation"], { defaultValue: 0, minimum: -180, maximum: 180, step: 1, digitCount: 2, ratio: DEGREES_PER_RADIAN, unit: "°", isShown: isLit });
		this.#addNumber(parent, "reflectionIntensity", ["environment", "reflectionIntensity"], { defaultValue: 1, minimum: 0, maximum: 3, isShown: isLit });
		this.#addToggle(parent, "isSkyVisible", ["environment", "isSkyVisible"], { offValue: false, isShown: isLit });
		this.#addNumber(parent, "skyBlur", ["environment", "skyBlur"], { defaultValue: 0, minimum: 0, maximum: 1, isShown: isSkyShown });
		this.#addColor(parent, "backgroundColor", ["environment", "backgroundColor"], {
			defaultValue: [0, 0, 0], isShown: () => !isSkyShown(),
			also: (data, color) => data.fog !== undefined && data.fog !== null ? writeValue(data, ["fog", "color"], color) : data, // 바닥이 배경으로 이어지게 안개도 같은 색으로.
		});
		this.#addNumber(parent, "backgroundAlpha", ["environment", "backgroundAlpha"], { defaultValue: 1, minimum: 0, maximum: 1, isShown: () => !isSkyShown() });
		const isFoggy = () => {
			const fog = this.#document.getData().fog;
			return fog !== undefined && fog !== null && fog.isEnabled !== false;
		};
		this.#addToggle(parent, "hasFog", ["fog"], {
			readIsOn: isFoggy,
			write: (data, isOn) => {
				if (isOn && (data.fog === undefined || data.fog === null)) {
					const settings = readSettings();
					const color = isSkyShown() ? (readValue(data, ["environment", "sky", "horizonColor"]) !== undefined ? settings.sky.horizonColor : [0.7, 0.84, 0.95]) : (settings.backgroundColor !== undefined ? settings.backgroundColor : [0, 0, 0]);
					const distance = this.#viewport.getCamera().readView().distance;
					return { ...data, fog: { color: color, startDistance: roundValue(distance, 2), endDistance: roundValue(distance * 6, 2) } };
				}
				return writeValue(data, ["fog", "isEnabled"], isOn ? undefined : false);
			},
		});
		this.#addColor(parent, "fogColor", ["fog", "color"], { defaultValue: [0.5, 0.5, 0.5], isShown: isFoggy });
		this.#addNumber(parent, "fogStart", ["fog", "startDistance"], { defaultValue: 0, step: 0.1, digitCount: 2, isShown: isFoggy });
		this.#addNumber(parent, "fogEnd", ["fog", "endDistance"], { defaultValue: 100, step: 0.1, digitCount: 2, isShown: isFoggy });
	}

	//==============================================================================
	// 후처리.
	//==============================================================================
	#buildPostProcessRows(parent) {
		const readSettings = () => {
			const postProcess = this.#document.getData().postProcess;
			return postProcess !== undefined && postProcess !== null ? postProcess : null;
		};
		const isEnabled = () => readSettings() !== null && readSettings().isEnabled !== false;
		const readGroup = (name) => isEnabled() && readSettings()[name] !== undefined ? readSettings()[name] : {};
		const isBloomOn = () => isEnabled() && readGroup("bloom").isEnabled !== false;
		const isOcclusionOn = () => isEnabled() && readGroup("ambientOcclusion").isEnabled === true;
		const hasLevels = () => readGroup("bloom").levelCount !== undefined;
		this.#addToggle(parent, "hasPostProcess", ["postProcess"], { readIsOn: isEnabled, write: (data, isOn) => isOn && readSettings() === null ? { ...data, postProcess: { sampleCount: 4, depthBits: 24, fxaa: { isEnabled: true }, bloom: { isEnabled: false } } } : writeValue(data, ["postProcess", "isEnabled"], isOn ? undefined : false) });
		this.#addNumber(parent, "exposure", ["postProcess", "exposure"], { defaultValue: 1, minimum: 0, maximum: 4, isShown: isEnabled });
		this.#addSelect(parent, "toneMapping", ["postProcess", "toneMapping"], { defaultValue: ToneMapping.aces, isShown: isEnabled, readItems: () => System.Object.values(ToneMapping).map((name) => ({ value: name, text: readNamedText("toneMapping", name) })) });
		this.#addToggle(parent, "hasBloom", ["postProcess", "bloom", "isEnabled"], { readIsOn: (value) => value !== false, offValue: false, isShown: isEnabled });
		this.#addNumber(parent, "bloomStrength", ["postProcess", "bloom", "strength"], { defaultValue: 0.6, minimum: 0, maximum: 2, isShown: isBloomOn });
		this.#addNumber(parent, "bloomThreshold", ["postProcess", "bloom", "threshold"], { defaultValue: 1, minimum: 0, maximum: 4, isShown: () => isBloomOn() && hasLevels() });
		this.#addNumber(parent, "bloomThreshold", ["postProcess", "bloom", "thresholdStart"], { defaultValue: 0.9, minimum: 0, maximum: 4, isShown: () => isBloomOn() && !hasLevels() });
		this.#addToggle(parent, "hasAmbientOcclusion", ["postProcess", "ambientOcclusion", "isEnabled"], { offValue: false, isShown: isEnabled });
		this.#addNumber(parent, "ambientOcclusionIntensity", ["postProcess", "ambientOcclusion", "intensity"], { defaultValue: 0.5, minimum: 0, maximum: 1, isShown: isOcclusionOn });
		this.#addNumber(parent, "ambientOcclusionRadius", ["postProcess", "ambientOcclusion", "radius"], { defaultValue: 0.5, minimum: 0.02, maximum: 2, isShown: isOcclusionOn });
		this.#addToggle(parent, "hasScreenReflection", ["postProcess", "screenReflection", "isEnabled"], { offValue: false, isShown: isEnabled });
		this.#addNumber(parent, "saturation", ["postProcess", "colorGrade", "saturation"], { defaultValue: 1, minimum: 0, maximum: 2, isShown: isEnabled });
		this.#addNumber(parent, "contrast", ["postProcess", "colorGrade", "contrast"], { defaultValue: 1, minimum: 0.5, maximum: 1.5, isShown: isEnabled });
		this.#addNumber(parent, "vignette", ["postProcess", "vignetteStrength"], { defaultValue: 0, minimum: 0, maximum: 1, isShown: isEnabled });
		this.#addToggle(parent, "hasFxaa", ["postProcess", "fxaa"], { readIsOn: (value) => value !== undefined && value.isEnabled !== false, isShown: isEnabled, write: (data, isOn) => writeValue(data, ["postProcess", "fxaa", "isEnabled"], isOn) });
	}

	//==============================================================================
	// 화면 바깥선.
	//==============================================================================
	#buildOutlineRows(parent) {
		const isEnabled = () => {
			const outline = this.#document.getData().screenOutline;
			return outline !== undefined && outline !== null && outline.isEnabled !== false;
		};
		this.#addToggle(parent, "hasOutline", ["screenOutline"], { readIsOn: isEnabled, write: (data, isOn) => isOn && (data.screenOutline === undefined || data.screenOutline === null) ? { ...data, screenOutline: {} } : writeValue(data, ["screenOutline", "isEnabled"], isOn ? undefined : false) });
		this.#addColor(parent, "outlineColor", ["screenOutline", "color"], { defaultValue: [0, 0, 0, 1], isShown: isEnabled });
		this.#addNumber(parent, "outlineWidth", ["screenOutline", "width"], { defaultValue: 2, minimum: 0, maximum: 10, step: 0.1, digitCount: 2, isShown: isEnabled });
	}
}


//==============================================================================
// 전역 함수 목록.
//==============================================================================
//==============================================================================
// 글 한 칸. (Enter 나 떠날 때 담고 Esc 는 그만둔다, commit 이 false 면 받지 못하는 글이라 붉은 테를 두른다)
//==============================================================================
function createTextField(label, placeholder, commit) {
	const element = createElement("input", "textField", { type: "text", spellcheck: "false", "aria-label": label, placeholder: placeholder });
	let shownValue = "";
	element.addEventListener("keydown", (keyboardEvent) => {
		if (!keyboardEvent.ctrlKey && !keyboardEvent.metaKey) { // 저장과 열기는 칸에 적는 중에도 듣는다.
			keyboardEvent.stopPropagation();
		}
		if (keyboardEvent.key === "Enter") {
			element.blur();
		}
		else if (keyboardEvent.key === "Escape") {
			element.value = shownValue;
			element.blur();
		}
	});
	element.addEventListener("focus", () => element.classList.remove("isWrong"));
	element.addEventListener("blur", () => {
		if (element.value !== shownValue) {
			element.classList.toggle("isWrong", !commit(element.value));
		}
	});
	return {
		element: element,
		// 서로 다르면 null. (적는 동안에는 건드리지 않는다)
		setValue: (value) => {
			shownValue = value !== null ? value : "";
			element.placeholder = value !== null ? placeholder : readViewerText("mixed");
			if (System.document.activeElement !== element && !element.classList.contains("isWrong") && element.value !== shownValue) {
				element.value = shownValue;
			}
		},
	};
}

//==============================================================================
// 사용자 데이터의 값과 글. (JSON 으로 읽히면 그 값, 아니면 글 그대로, null 은 빈 칸과 같아 받지 않는다)
//==============================================================================
function parseDataText(text) {
	try {
		return System.JSON.parse(text);
	}
	catch {
		return text;
	}
}

function composeDataText(value) {
	return typeof value === "string" && parseDataText(value) === value ? value : System.JSON.stringify(value);
}

//==============================================================================
// 빛의 색을 세기와 빛깔로 나누기. (세기는 가장 큰 채널)
//==============================================================================
function splitLightColor(color, rememberedTint) {
	const intensity = System.Math.max(color[0], color[1], color[2]);
	return { intensity: intensity, tint: intensity > 0 ? color.map((value) => value / intensity) : (rememberedTint !== undefined ? rememberedTint : [1, 1, 1]) };
}

//==============================================================================
// 문서의 고르는 값의 사람 말. (모르는 값이면 그대로)
//==============================================================================
function readNamedText(groupName, name) {
	const textName = `${groupName}.${name}`;
	return hasViewerText(textName) ? readViewerText(textName) : name;
}
