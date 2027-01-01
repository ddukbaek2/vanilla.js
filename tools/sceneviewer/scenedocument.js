//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { FoliageData } from "../../src/graphics3d/foliagedata.js";
import { Scene3D } from "../../src/graphics3d/scene3d.js";
import { TerrainData } from "../../src/graphics3d/terraindata.js";
import { isSameSceneValue, joinScenePath, SceneSection3D, writeSceneText } from "../../src/graphics3d/scene3ddocument.js";
import { mapFoliageLevels, readDifference, readFileTable, readLightmapFileNames, readList, readPrefabBytes, readSceneText, readWholeFileTable, SceneLayout, stripMissingModel, stripMissingSections, stripMissingTextures, writeValue } from "./scenedata.js";
import { readFileName, SCENE_FILE_SUFFIX } from "./scenefile.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
const VIEW_CAMERA_NAME = "__editorView"; // 도구가 둘러보는 카메라. (엔진의 씬에만 두고 저장하는 글에는 넣지 않는다)
const FOLLOWED_UNLIT_NAME = "__editorUnlit"; // 빛 없이 보기에서 재질을 적지 않은 모델이 쓰는 재질.
const FOLLOWED_UNLIT_MATERIAL = System.Object.freeze({ name: FOLLOWED_UNLIT_NAME, type: "unlit", isMaterialFollowed: true });
const UNLIT_FILE_MARK = "__editorUnlit "; // 빛 없이 보기에서 프리팹 대신 엔진에 주는 파일의 이름 앞. (빛 없는 재질로 바꿔 지은 것)
const PREFAB_FILE_PATTERN = /\.json$/i;
const HISTORY_LIMIT = 300;
const EDIT_HISTORY_BYTE_LIMIT = 192 * 1024 * 1024; // 되돌리기가 쥐는 지형과 심은 것의 값의 크기. (넘으면 오래된 칸부터 버린다)

export const ViewMode = System.Object.freeze({
	shaded: "shaded",
	unlit: "unlit",
	normal: "normal",
	wireframe: "wireframe",
});


//==============================================================================
// 고치고 있는 씬. (문서 하나와 그것을 그리는 Scene3D, 되돌리기, 고른 것, 파일)
// - 문서(data)가 하나뿐인 원본이다. 고치기는 모두 새 문서를 지어 change 에 주고, 엔진의 Scene3D 에는 앞 문서와 다른 칸만 공개 API 로 옮긴다.
//   그래서 되돌리기와 여럿을 한꺼번에 고치는 일도 한 길로 되고, 엔진에는 한 번에 옮긴다.
// - 파일은 연 씬의 것만 쥔다. 다른 씬을 열면 앞 씬의 파일은 버린다. (이름이 같은 다른 파일로 말없이 채우지 않게)
// - 없는 파일은 엔진에 옮길 때만 뺀다. 문서에는 남아 있어, 파일을 주면 그 자리에 나타나고 저장한 글도 그대로다.
// - 프리팹 파일을 지어 넣거나 바꾼 것도 되돌리기에 든다. 파일이 바뀌면 놓인 자리마다 따라 바뀐다.
// - 지형의 붓질은 문서가 아니라 엔진이 쥔 지형 자료를 바로 고친다. 되돌리기에는 바뀐 네모의 값 한 벌만 두고, 되돌릴 때 지금 값과 맞바꾼다.
//   지형 파일의 바이트는 저장하거나 읽을 때 자료에서 짓는다. (getFileBytes)
// - 뿌리기의 붓질도 같다. 자료를 바로 고치고, 되돌리기에는 바뀐 것(FoliageData 의 { removed, added })을 둔다. 지형을 깎으면 그 위에 심은 것이 따라 붙고, 그 바뀐 것까지 같은 칸에 든다.
// - 끄는 동안은 beginInteraction 뒤에 preview 로 바꾸고, 놓을 때 commitInteraction 으로 되돌리기 한 칸을 남긴다.
//   끄는 사이 다른 고치기(단축키, 메뉴, 늦게 끝난 읽기)가 들어오면 끌던 것까지를 한 칸으로 남기고 끌기를 끝낸다. 끌던 쪽이 이어 준 preview 는 받지 않는다. (getInterruptCount 로 안다)
// - 저장은 createSaveMark 로 적어 둔 때의 것을 쓰고 그 표를 markSaved 에 준다. 쓰는 사이 고친 것은 저장하지 않은 것으로 남는다.
//==============================================================================
export class SceneDocument {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { WebGL2RenderingContext } */ #webGL2RenderingContext;
	/** @private @type { Scene3D | null } */ #scene;
	/** @private @type { object } */ #data;
	/** @private @type { object } */ #originalData; // 열 때의 문서. (값마다 처음 값으로 되돌릴 때)
	/** @private @type { object } */ #appliedData; // 엔진에 옮긴 문서.
	/** @private @type { SceneLayout } */ #layout;
	/** @private @type { object | null } */ #source; // { key, name, readFile }.
	/** @private @type { Map<string, Uint8Array> } */ #fileTable; // 경로 → 바이트.
	/** @private @type { Set<string> } */ #missingFileSet;
	/** @private @type { Array<string> } */ #unreadSectionList;
	/** @private @type { Set<string> } */ #linkedFileSet; // 씬 문서에는 없지만 모델이 가리켜 읽은 파일. (FBX 의 바깥 텍스처)
	/** @private @type { Set<string> } */ #madeFileSet; // 도구가 짓고 아직 디스크에 쓰지 않은 프리팹 파일.
	/** @private @type { WeakMap<Uint8Array, object> } */ #prefabCache; // 바이트 → { path, prefab }.
	/** @private @type { WeakMap<Uint8Array, Array<string>> } */ #lightmapNameCache; // lightmap.json 의 바이트 → 곁의 파일 이름들.
	/** @private @type { Array<object> } */ #history; // { label, before, after, selectionBefore, selectionAfter, isView, mergeKey, fileList, terrainEdit, foliageEditList }.
	/** @private @type { number } */ #historyIndex;
	/** @private @type { number } */ #savedIndex; // 저장한 때의 자리. (그 자리로 돌아올 수 없으면 -1)
	/** @private @type { number } */ #droppedHistoryCount; // 너무 많아 버린 오래된 칸의 수.
	/** @private @type { object | null } */ #interaction; // 끄는 동안의 시작. ({ data, selection, label })
	/** @private @type { number } */ #interruptCount; // 끌기와 붓질을 다른 고치기가 끝낸 횟수.
	/** @private @type { Map<string, object> } */ #editedFileTable; // 지형과 뿌리기 파일의 경로 → { data, isStale, version, savedVersion }. (고친 것만)
	/** @private @type { Set<string> } */ #bundledFileSet; // 도구에 들어 있고 아직 디스크에 쓰지 않은 파일.
	/** @private @type { WeakMap<object, number> } */ #terrainRevisionTable; // TerrainData → 높이를 고친 횟수.
	/** @private @type { number } */ #editVersionCount;
	/** @private @type { object | null } */ #terrainStroke; // 누르고 있는 붓질. ({ label, path, data, kind, snapshot, region, foliageTable })
	/** @private @type { object | null } */ #foliageStroke; // 심고 지우는 붓질. ({ label, name, data, changeStack, typeStep })
	/** @private @type { Map<string, Uint8Array> } */ #engineBytesTable; // 엔진이 그 경로에서 읽었을 바이트. (다른 바이트로 바꿀 때만 새 파일이라고 알린다)
	/** @private @type { Set<string> } */ #staleSectionSet; // 경로는 그대로인데 파일이 바뀌어 엔진이 다시 읽어야 하는 구역. (다시 구운 라이트맵과 프로브)
	/** @private @type { Array<string> } */ #selection; // 고른 것의 번호표. ("object:이름", 마지막이 기준)
	/** @private @type { string } */ #viewMode;
	/** @private @type { WeakMap<object, object> } */ #projectionCache;
	/** @private @type { number } */ #frozenCount; // 0 보다 크면 그리지 않고 앞 화면을 둔다. (물체를 빼고 다른 것으로 바꾸는 동안)
	/** @private @type { Function } */ #changedEvent; // (이유) => void. ("open", "data", "selection", "files")
	/** @private @type { Function } */ #errorEvent; // (오류) => void.
	/** @private @type { number } */ #openSerial;
	/** @private @type { Promise<void> } */ #idlePromise;

	/**
	 * @param { WebGL2RenderingContext } webGL2RenderingContext - 그릴 렌더링 컨텍스트.
	 * @param { Function } changedEvent - 바뀐 뒤 부를 함수.
	 * @param { Function } errorEvent - 읽지 못했을 때 부를 함수.
	 */
	constructor(webGL2RenderingContext, changedEvent, errorEvent) {
		this.#webGL2RenderingContext = webGL2RenderingContext;
		this.#scene = null;
		this.#data = { kind: "scene3d", version: 1 };
		this.#originalData = this.#data;
		this.#appliedData = this.#data;
		this.#layout = new SceneLayout();
		this.#source = null;
		this.#fileTable = new System.Map();
		this.#missingFileSet = new System.Set();
		this.#unreadSectionList = [];
		this.#linkedFileSet = new System.Set();
		this.#madeFileSet = new System.Set();
		this.#prefabCache = new System.WeakMap();
		this.#lightmapNameCache = new System.WeakMap();
		this.#history = [];
		this.#historyIndex = 0;
		this.#savedIndex = 0;
		this.#droppedHistoryCount = 0;
		this.#interaction = null;
		this.#interruptCount = 0;
		this.#editedFileTable = new System.Map();
		this.#terrainRevisionTable = new System.WeakMap();
		this.#editVersionCount = 0;
		this.#terrainStroke = null;
		this.#foliageStroke = null;
		this.#engineBytesTable = new System.Map();
		this.#staleSectionSet = new System.Set();
		this.#bundledFileSet = new System.Set();
		this.#selection = [];
		this.#viewMode = ViewMode.shaded;
		this.#projectionCache = new System.WeakMap();
		this.#frozenCount = 0;
		this.#changedEvent = changedEvent;
		this.#errorEvent = errorEvent;
		this.#openSerial = 0;
		this.#idlePromise = System.Promise.resolve();
	}

	//==============================================================================
	// 열기. (파일을 다 읽은 뒤 바꾼다, 없는 파일은 적어 두고 그것 없이 연다)
	//==============================================================================
	/**
	 * @param { object } source - { key, name, jsonText, readFile (async (경로) → Uint8Array | null) }.
	 * @param { boolean } [isStrict] - 파일이 하나라도 없으면 던질지. (고정 화면)
	 * @param { boolean } [isSameScene] - 연 씬을 처음부터 다시 여는 것인지. (읽지 못하는 파일은 쥐고 있던 것을 쓴다)
	 * @returns { Promise<boolean> } 이 씬으로 바뀌었으면 true. (여는 사이 다른 씬을 열었으면 false)
	 */
	async open(source, isStrict = false, isSameScene = false) {
		this.#openSerial += 1;
		const serial = this.#openSerial;
		const data = readSceneText(source.jsonText);
		const missingFileSet = new System.Set();
		if (isSameScene) {
			this.#editedFileTable.forEach((entry, path) => this.getFileBytes(path)); // 붓으로 고친 것을 바이트로 남긴다.
		}
		const fileTable = new System.Map(isSameScene ? this.#fileTable : []);
		const readFile = async (path) => {
			let bytes = null;
			try {
				bytes = await source.readFile(path);
			}
			catch (error) {
				if (isStrict) {
					throw error;
				}
			}
			if (bytes !== null) {
				fileTable.set(path, bytes);
			}
			else if (!fileTable.has(path)) {
				missingFileSet.add(path);
			}
		};
		// 프리팹을 읽어야 그 안에서 쓰는 파일을 안다.
		const readPathSet = new System.Set();
		const readPrefab = (path) => this.#readPrefab(path, fileTable);
		for (let pathList = System.Array.from(readFileTable(data).keys()); pathList.length > 0; pathList = System.Array.from(readWholeFileTable(data, readPrefab).keys()).filter((path) => !readPathSet.has(path))) {
			pathList.forEach((path) => readPathSet.add(path));
			await System.Promise.all(pathList.map(readFile));
		}
		// 라이트맵은 지금 품질이 쓰지 않는 그림까지 담아야 다른 자리에 저장해도 빠지지 않는다. (없으면 엔진이 쓸 때 알린다)
		await System.Promise.all(this.#readLightmapPathList(data, fileTable).filter((path) => !fileTable.has(path)).map(async (path) => {
			try {
				const bytes = await source.readFile(path);
				if (bytes !== null) {
					fileTable.set(path, bytes);
				}
			}
			catch (error) {
				return;
			}
		}));
		if (serial !== this.#openSerial) {
			return false;
		}
		const projectedData = this.#projectData(data, missingFileSet, fileTable, new System.WeakMap());
		const linkedFileSet = new System.Set();
		const scene = await Scene3D.createFromFiles(this.#webGL2RenderingContext, writeSceneText(projectedData), async (path) => {
			if (readFileName(path).startsWith(UNLIT_FILE_MARK)) {
				return createUnlitPrefab(fileTable.get(path.replace(UNLIT_FILE_MARK, "")));
			}
			// 문서에 적힌 파일은 모두 담아 두었으니, 없는 것은 모델이 가리키는 텍스처다.
			const heldBytes = fileTable.get(path);
			const bytes = heldBytes !== undefined ? heldBytes : await source.readFile(path);
			if (bytes === null) {
				throw new System.Error(path);
			}
			if (heldBytes === undefined) {
				fileTable.set(path, bytes);
				linkedFileSet.add(path);
			}
			return bytes;
		});
		if (serial !== this.#openSerial) {
			scene.destroy();
			return false;
		}
		// 도구에서는 멀리 있는 구역까지 모두 읽어 둔다. (고르고 고치고 굽는다)
		scene.setStreamingEnabled(false);
		await scene.waitUntilStreamed();
		if (serial !== this.#openSerial) {
			scene.destroy();
			return false;
		}
		const unreadSectionList = readList(projectedData, "objects").map((object) => object.name).filter((name) => !scene.findObject(name).isStreamedIn());
		if (isStrict && unreadSectionList.length > 0) {
			scene.destroy();
			throw new System.Error(unreadSectionList.join(", "));
		}
		const previousScene = this.#scene;
		this.#scene = scene;
		if (previousScene !== null) {
			previousScene.destroy();
		}
		this.#source = source;
		this.#data = data;
		this.#originalData = data;
		this.#appliedData = projectedData;
		this.#fileTable = fileTable;
		this.#missingFileSet = missingFileSet;
		this.#unreadSectionList = unreadSectionList;
		this.#linkedFileSet = linkedFileSet;
		this.#madeFileSet = new System.Set();
		this.#projectionCache = new System.WeakMap();
		this.#history = [];
		this.#historyIndex = 0;
		this.#savedIndex = 0;
		this.#droppedHistoryCount = 0;
		this.#interaction = null;
		this.#interruptCount += 1;
		this.#editedFileTable = new System.Map();
		this.#terrainStroke = null;
		this.#foliageStroke = null;
		this.#engineBytesTable = new System.Map();
		this.#staleSectionSet = new System.Set();
		this.#bundledFileSet = new System.Set();
		this.#selection = [];
		this.#layout.setData(data);
		this.#synchronize();
		this.#changedEvent("open");
		return true;
	}

	getScene() {
		return this.#scene;
	}

	getData() {
		return this.#data;
	}

	getOriginalData() {
		return this.#originalData;
	}

	getLayout() {
		return this.#layout;
	}

	getSource() {
		return this.#source;
	}

	setSource(source) {
		this.#source = source;
	}

	getMissingFileList() {
		return System.Array.from(this.#missingFileSet);
	}

	getUnreadSectionList() {
		return this.#unreadSectionList; // 연 때에 안쪽을 읽지 못한 나눠 읽기의 물체.
	}

	getLinkedFileList() {
		return System.Array.from(this.#linkedFileSet);
	}

	//==============================================================================
	// 읽은 프리팹. (엔진이 펼치는 꼴, 파일이 없거나 씬 파일이 아니면 null)
	//==============================================================================
	readPrefab = (path) => this.#readPrefab(path, this.#fileTable);

	#readPrefab(path, fileTable) {
		const bytes = fileTable.get(joinScenePath("", path));
		if (bytes === undefined) {
			return null;
		}
		const cached = this.#prefabCache.get(bytes);
		if (cached !== undefined && cached.path === path) {
			return cached.prefab;
		}
		const prefab = readPrefabBytes(bytes, joinScenePath("", path));
		this.#prefabCache.set(bytes, { path: path, prefab: prefab });
		return prefab;
	}

	//==============================================================================
	// 프리팹 안의 것과 구운 라이트맵의 그림과 모형까지 씬이 쓰는 파일. (경로 → 갈래)
	//==============================================================================
	readFileTable() {
		const usedTable = readWholeFileTable(this.#data, this.readPrefab);
		for (const path of this.#readLightmapPathList(this.#data, this.#fileTable)) {
			if (!usedTable.has(path)) {
				usedTable.set(path, "data");
			}
		}
		return usedTable;
	}

	#readLightmapPathList(data, fileTable) {
		const bakePath = typeof data.lightmap === "string" ? joinScenePath("", data.lightmap) : "";
		const bytes = fileTable.get(bakePath);
		if (bytes === undefined) {
			return [];
		}
		if (!this.#lightmapNameCache.has(bytes)) {
			this.#lightmapNameCache.set(bytes, readLightmapFileNames(bytes));
		}
		return this.#lightmapNameCache.get(bytes).map((name) => joinScenePath(bakePath.slice(0, bakePath.lastIndexOf("/") + 1), name));
	}

	//==============================================================================
	// 없는 파일이 있어 그리지 못하는 물체인지. (프리팹은 안에서 쓰는 파일까지)
	//==============================================================================
	hasMissingFile(object) {
		if (this.#missingFileSet.size === 0) {
			return false;
		}
		return (object.model !== undefined && this.#missingFileSet.has(joinScenePath("", object.model))) || [object.terrain, object.foliage].some((ground) => ground !== undefined && this.#missingFileSet.has(joinScenePath("", ground.file))) || (object.prefab !== undefined && this.#isPrefabBroken(object.prefab, this.#missingFileSet, this.#fileTable));
	}

	#isPrefabBroken(path, missingFileSet, fileTable) {
		return System.Array.from(readWholeFileTable({ objects: [{ prefab: path }] }, (innerPath) => this.#readPrefab(innerPath, fileTable)).keys()).some((innerPath) => missingFileSet.has(innerPath));
	}

	//==============================================================================
	// 모델에서 다 읽지 못한 것. (경로 → 엔진이 알린 것의 목록)
	//==============================================================================
	readModelWarnings() {
		const warningTable = new System.Map();
		const add = (path, sceneObject) => {
			if (!warningTable.has(path) && sceneObject.getModelWarningList().length > 0) {
				warningTable.set(path, sceneObject.getModelWarningList());
			}
		};
		const shownPrefabSet = new System.Set();
		for (const object of readList(this.#data, "objects")) {
			const sceneObject = object.model !== undefined || object.prefab !== undefined ? this.#scene.findObject(object.name) : null;
			if (sceneObject === null || shownPrefabSet.has(object.prefab)) {
				continue;
			}
			if (object.model !== undefined) {
				add(object.model, sceneObject);
				continue;
			}
			shownPrefabSet.add(object.prefab);
			sceneObject.getPrefabObjectList().forEach((part) => add(part.getSettings().model, part));
		}
		return warningTable;
	}

	isFrozen() {
		return this.#frozenCount > 0;
	}

	//==============================================================================
	// 저장할 글. (돌아가는 클립은 지금 시각까지, 도구의 카메라는 들지 않는다)
	//==============================================================================
	toText() {
		let data = this.#data;
		for (const object of readList(data, "objects")) {
			const sceneObject = object.animation !== undefined && this.#scene !== null ? this.#scene.findObject(object.name) : null;
			if (sceneObject === null) {
				continue;
			}
			if (object.animation.isLoop === false && object.animation.isPlaying !== false) {
				continue; // 한 번만 도는 클립은 적어 둔 시각에서 시작한다. (에디터에서 끝난 채로 저장하면 게임에서 돌지 않는다)
			}
			const time = sceneObject.getAnimationTime();
			if (time !== (object.animation.time !== undefined ? object.animation.time : 0)) {
				data = writeValue(data, ["objects", { name: object.name }, "animation", "time"], time);
			}
		}
		return writeSceneText(data);
	}

	//==============================================================================
	// 고치기. (되돌리기 한 칸, 같은 mergeKey 로 이어 고치면 앞 칸에 합친다)
	//==============================================================================
	/**
	 * @param { string } label - 되돌리기에 보일 이름.
	 * @param { object } nextData - 고친 문서.
	 * @param { object } [options] - { selection, isView (보는 카메라를 옮긴 것이라 저장하라고 묻지 않는다), mergeKey, fileList (함께 바꾸는 프리팹 파일이나 새로 짓는 파일, { path, bytes }), foliageChangeList (함께 고치는 뿌리기, { name, stepList }, 걸음은 changeFoliage) }.
	 */
	change(label, nextData, options = {}) {
		this.#endStroke();
		this.#endInteraction(label);
		const selection = options.selection !== undefined ? options.selection : this.#selection;
		const fileList = (options.fileList !== undefined ? options.fileList : []).map(({ path, bytes }) => ({ path: path, before: this.getFileBytes(path), after: bytes }));
		const terrainEdit = options.terrainEdit !== undefined ? options.terrainEdit : null;
		const foliageEditList = (options.foliageChangeList !== undefined ? options.foliageChangeList : []).map(({ name, stepList }) => this.#createFoliageEdit(name, stepList)).filter((edit) => edit !== null);
		if (nextData === this.#data && fileList.length === 0 && terrainEdit === null && foliageEditList.length === 0) {
			if (options.selection !== undefined) {
				this.setSelection(selection);
			}
			return;
		}
		this.#pushHistory({ label: label, before: this.#data, after: nextData, selectionBefore: this.#selection, selectionAfter: selection, isView: options.isView === true, mergeKey: options.mergeKey !== undefined ? options.mergeKey : null, fileList: fileList, terrainEdit: terrainEdit, foliageEditList: foliageEditList });
		this.#selection = selection;
		this.#writeFiles(fileList.map(({ path, after }) => [path, after]));
		this.#setData(nextData);
	}

	#pushHistory(entry) {
		if (this.#savedIndex > this.#historyIndex) {
			this.#savedIndex = -1;
		}
		this.#history.length = this.#historyIndex;
		const lastEntry = this.#historyIndex > 0 ? this.#history[this.#historyIndex - 1] : null;
		if (lastEntry !== null && entry.mergeKey !== null && lastEntry.mergeKey === entry.mergeKey && this.#savedIndex !== this.#historyIndex) {
			lastEntry.after = entry.after;
			lastEntry.selectionAfter = entry.selectionAfter;
			return;
		}
		this.#history.push(entry);
		let editByteCount = this.#history.reduce((total, item) => total + readEditByteLength(item), 0);
		while (this.#history.length > HISTORY_LIMIT || (editByteCount > EDIT_HISTORY_BYTE_LIMIT && this.#history.length > 1)) {
			editByteCount -= readEditByteLength(this.#history.shift());
			this.#droppedHistoryCount += 1;
			this.#savedIndex = this.#savedIndex > 0 ? this.#savedIndex - 1 : -1;
		}
		this.#historyIndex = this.#history.length;
	}

	//==============================================================================
	// 지형의 붓질 시작. (누를 때, 고치는 값을 통째로 떠 두고 뗄 때 바뀐 네모만 남긴다)
	//==============================================================================
	/**
	 * @param { string } name - 지형 물체의 이름.
	 * @param { string } kind - 고치는 값. ("heights" 높이, "weights" 레이어 무게, "holes" 구멍)
	 * @param { string } label - 되돌리기에 보일 이름.
	 * @returns { TerrainData | null } 고칠 자료. (아직 읽는 중이면 null)
	 */
	beginTerrainStroke(name, kind, label) {
		this.#endInteraction(label);
		this.#endStroke();
		const data = this.readTerrainData(name);
		if (data === null) {
			return null;
		}
		const path = joinScenePath("", this.#layout.findObject(name).terrain.file);
		this.#terrainStroke = { label: label, path: path, data: data, kind: kind, snapshot: readTerrainValues(data, kind), region: null, foliageTable: new System.Map() };
		return data;
	}

	isTerrainStroking() {
		return this.#terrainStroke !== null;
	}

	//==============================================================================
	// 붓이 고친 네모를 화면에 옮기고 모으기.
	//==============================================================================
	updateTerrainStroke(region) {
		const stroke = this.#terrainStroke;
		if (stroke === null || region === null) {
			return;
		}
		stroke.region = TerrainData.uniteRegions(stroke.region, region);
		this.#showTerrainEdit(stroke.data, stroke.kind, region);
		if (stroke.kind !== "weights") {
			this.#fitFoliage(stroke, region);
		}
	}

	//==============================================================================
	// 바뀐 땅 위에 심은 것을 땅에 맞추기. (깎은 높이에 다시 붙이고, 구멍이 뚫리거나 지형이 줄어 땅이 없어진 것은 지운다, 바뀐 것은 stroke 에 모은다)
	//==============================================================================
	#fitFoliage(stroke, region) {
		const fittedSet = new System.Set();
		for (const { name, foliage } of readList(this.#data, "objects")) {
			const foliageData = foliage !== undefined ? this.readFoliageData(name) : null;
			if (foliageData === null || fittedSet.has(foliageData) || typeof foliage.surface !== "string" || this.readTerrainData(foliage.surface) !== stroke.data) {
				continue;
			}
			fittedSet.add(foliageData);
			if (!stroke.foliageTable.has(foliageData)) {
				stroke.foliageTable.set(foliageData, { name: name, changeStack: new FoliageChangeStack() });
			}
			const { changeStack } = stroke.foliageTable.get(foliageData);
			const sceneObject = this.#scene.findObject(name);
			if (stroke.kind !== "heights") {
				const change = foliageData.removeInstances(foliageData.findUnsupportedInstances(sceneObject.createFoliageSurface(), region !== undefined ? this.#readFoliageArea(sceneObject, foliage.surface, region) : null));
				if (change !== null) {
					changeStack.add(change);
					sceneObject.updateFoliage();
				}
			}
			if (stroke.kind !== "holes") {
				changeStack.add(sceneObject.snapFoliage(region));
			}
		}
	}

	//==============================================================================
	// 지형의 네모를 뿌리기의 좌표로.
	//==============================================================================
	#readFoliageArea(sceneObject, terrainName, region) {
		const terrainObject = this.#scene.findObject(terrainName);
		const area = FoliageData.readTerrainArea(terrainObject.getTerrainData(), region);
		const [origin, terrainOrigin] = [sceneObject.getWorldMatrix().getElements(), terrainObject.getWorldMatrix().getElements()];
		return { ...area, x: area.x - origin[12] + terrainOrigin[12], z: area.z - origin[14] + terrainOrigin[14] };
	}

	#endStroke() {
		if (this.#terrainStroke !== null || this.#foliageStroke !== null) {
			this.#interruptCount += 1;
		}
		this.endTerrainStroke();
		this.endFoliageStroke();
	}

	//==============================================================================
	// 붓질 끝. (되돌리기 한 칸, 바뀐 것이 없으면 남기지 않는다)
	//==============================================================================
	endTerrainStroke() {
		const stroke = this.#terrainStroke;
		this.#terrainStroke = null;
		if (stroke === null || stroke.region === null) {
			return;
		}
		const { label, data, kind, region } = stroke;
		const values = kind === "weights" ? cutRegion(stroke.snapshot, region, data.getWeightResolution(), 4, data.getWeightSliceCount()) : cutRegion(stroke.snapshot, region, kind === "heights" ? data.getResolution() : data.getResolution() - 1, 1, 1);
		this.#recordTerrainEdit(label, this.#createTerrainEdit(stroke.path, data, kind, region, values), stroke);
	}

	#recordTerrainEdit(label, terrainEdit, stroke) {
		const foliageEditList = System.Array.from(stroke.foliageTable.values()).map(({ name, changeStack }) => this.#recordFoliageEdit(name, [{ kind: "instances", change: changeStack.unite() }])).filter((edit) => edit !== null);
		this.#pushHistory({ label: label, before: this.#data, after: this.#data, selectionBefore: this.#selection, selectionAfter: this.#selection, isView: false, mergeKey: null, fileList: [], terrainEdit: terrainEdit, foliageEditList: foliageEditList });
		this.#changedEvent("data");
	}

	cancelTerrainStroke() {
		const stroke = this.#terrainStroke;
		this.#terrainStroke = null;
		if (stroke !== null && stroke.region !== null) {
			if (stroke.kind === "holes") {
				stroke.data.writeHoles(readWholeHoleRegion(stroke.data), stroke.snapshot);
			}
			else {
				(stroke.kind === "heights" ? stroke.data.getHeights() : stroke.data.getWeights()).set(stroke.snapshot);
			}
			this.#showTerrainEdit(stroke.data, stroke.kind, stroke.region);
			for (const [foliageData, { changeStack }] of stroke.foliageTable) {
				changeStack.revert(foliageData);
				this.#showFoliageEdit(foliageData);
			}
		}
	}

	//==============================================================================
	// 뿌리기의 붓질 시작. (누를 때, 뗄 때까지 심고 지운 것이 되돌리기 한 칸이다)
	//==============================================================================
	/**
	 * @param { string } name - 뿌리기 물체의 이름.
	 * @param { string } label - 되돌리기에 보일 이름.
	 * @returns { FoliageData | null } 고칠 자료. (아직 읽는 중이면 null)
	 */
	beginFoliageStroke(name, label) {
		this.#endInteraction(label);
		this.#endStroke();
		const data = this.readFoliageData(name);
		if (data === null) {
			return null;
		}
		this.#foliageStroke = { label: label, name: name, data: data, changeStack: new FoliageChangeStack(), typeStep: null };
		return data;
	}

	isFoliageStroking() {
		return this.#foliageStroke !== null;
	}

	//==============================================================================
	// 붓이 심거나 지운 것을 화면에 옮기고 모으기. (FoliageData 의 편집 함수가 돌려준 것, null 이면 하지 않는다)
	//==============================================================================
	updateFoliageStroke(change) {
		const stroke = this.#foliageStroke;
		if (stroke !== null && change !== null) {
			stroke.changeStack.add(change);
			this.#showFoliageEdit(stroke.data);
		}
	}

	endFoliageStroke() {
		const stroke = this.#foliageStroke;
		this.#foliageStroke = null;
		if (stroke === null) {
			return;
		}
		const stepList = [...(stroke.typeStep !== null ? [{ ...stroke.typeStep, after: stroke.data.getType(stroke.typeStep.typeIndex) }] : []), { kind: "instances", change: stroke.changeStack.unite() }];
		const foliageEdit = this.#recordFoliageEdit(stroke.name, stepList);
		if (foliageEdit !== null) {
			this.#pushHistory({ label: stroke.label, before: this.#data, after: this.#data, selectionBefore: this.#selection, selectionAfter: this.#selection, isView: false, mergeKey: null, fileList: [], terrainEdit: null, foliageEditList: [foliageEdit] });
			this.#changedEvent("data");
		}
	}

	cancelFoliageStroke() {
		const stroke = this.#foliageStroke;
		this.#foliageStroke = null;
		if (stroke !== null) {
			stroke.changeStack.revert(stroke.data);
			if (stroke.typeStep !== null) {
				stroke.data.setType(stroke.typeStep.typeIndex, stroke.typeStep.before);
			}
			this.#showFoliageEdit(stroke.data);
			this.#changedEvent("data");
		}
	}

	//==============================================================================
	// 종류의 심는 값을 끄는 동안 바꾸기. (놓을 때 endFoliageStroke, 그때까지가 되돌리기 한 칸)
	//==============================================================================
	/**
	 * @param { string } label - 되돌리기에 보일 이름.
	 * @param { string } name - 뿌리기 물체의 이름.
	 * @param { number } typeIndex - 종류.
	 * @param { object } values - 바꿀 칸. (FoliageData.setType)
	 * @returns { boolean } 바꿨는지. (맞지 않는 값이면 false)
	 */
	previewFoliageType(label, name, typeIndex, values) {
		const data = this.readFoliageData(name);
		if (data === null || data.getType(typeIndex) === null) {
			return false;
		}
		const stroke = this.#foliageStroke;
		if (stroke === null || stroke.data !== data || stroke.label !== label || stroke.typeStep === null || stroke.typeStep.typeIndex !== typeIndex) {
			this.beginFoliageStroke(name, label);
			this.#foliageStroke.typeStep = { kind: "set", typeIndex: typeIndex, before: data.getType(typeIndex), after: null };
		}
		if (!data.setType(typeIndex, values)) {
			return false;
		}
		this.#showFoliageEdit(data);
		this.#changedEvent("data");
		return true;
	}

	//==============================================================================
	// 뿌리기를 걸음으로 고치기. (종류를 더하고 빼는 것처럼 문서도 함께 바뀌는 일, 되돌리기 한 칸)
	//==============================================================================
	/**
	 * @param { string } label - 되돌리기에 보일 이름.
	 * @param { string } name - 뿌리기 물체의 이름.
	 * @param { Array<object> } stepList - 걸음. ({ kind: "insert", typeIndex, settings }, { kind: "remove", typeIndex }, { kind: "set", typeIndex, after }, { kind: "instances", change (이미 한 것) })
	 * @param { object } [nextData] - 고친 문서.
	 * @param { object } [options] - change 의 것.
	 */
	changeFoliage(label, name, stepList, nextData = this.#data, options = {}) {
		this.#endStroke();
		this.change(label, nextData, { ...options, foliageChangeList: [{ name: name, stepList: stepList }] });
	}

	#createFoliageEdit(name, stepList) {
		const data = this.readFoliageData(name);
		if (data === null) {
			return null;
		}
		const doneList = [];
		for (const step of stepList) {
			const doneStep = { ...step };
			if (step.kind === "remove") {
				doneStep.settings = data.getType(step.typeIndex);
			}
			else if (step.kind === "set") {
				doneStep.before = data.getType(step.typeIndex);
			}
			if (step.kind === "instances" || applyFoliageStep(data, doneStep)) {
				doneList.push(doneStep);
			}
		}
		const edit = this.#recordFoliageEdit(name, doneList);
		if (edit !== null) {
			this.#showFoliageEdit(data);
		}
		return edit;
	}

	#recordFoliageEdit(name, stepList) {
		const usedList = stepList.filter((step) => (step.kind !== "instances" || step.change !== null) && (step.kind !== "set" || !isSameSceneValue(step.before, step.after)));
		if (usedList.length === 0) {
			return null;
		}
		const data = this.readFoliageData(name);
		const path = joinScenePath("", this.#layout.findObject(name).foliage.file);
		const versionBefore = this.#readEditedEntry(path).version;
		this.#editVersionCount += 1;
		this.#markFileEdited(path, data, this.#editVersionCount);
		return { path: path, data: data, stepList: usedList, versionBefore: versionBefore, versionAfter: this.#editVersionCount };
	}

	//==============================================================================
	// 뿌리기의 고치기를 되돌리거나 다시 하기.
	//==============================================================================
	#swapFoliageEdits(foliageEditList, isUndone) {
		for (const { path, data, stepList, versionBefore, versionAfter } of isUndone ? foliageEditList.slice().reverse() : foliageEditList) {
			if (isUndone) {
				stepList.slice().reverse().forEach((step) => revertFoliageStep(data, step));
			}
			else {
				stepList.forEach((step) => applyFoliageStep(data, step));
			}
			this.#markFileEdited(path, data, isUndone ? versionBefore : versionAfter);
			this.#showFoliageEdit(data);
		}
	}

	#showFoliageEdit(data) {
		const object = readList(this.#data, "objects").find((entry) => entry.foliage !== undefined && this.readFoliageData(entry.name) === data);
		if (object !== undefined) {
			this.#scene.findObject(object.name).updateFoliage();
		}
	}

	//==============================================================================
	// 물체의 뿌리기 자료. (뿌리기가 아니거나 아직 읽는 중이면 null)
	//==============================================================================
	readFoliageData(name) {
		const sceneObject = this.#scene !== null ? this.#scene.findObject(name) : null;
		return sceneObject !== null ? sceneObject.getFoliageData() : null;
	}

	//==============================================================================
	// 지형의 레이어 수를 바꾸는 고치기. (자료와 문서의 레이어를 함께, 되돌리기 한 칸)
	//==============================================================================
	/**
	 * @param { string } label - 되돌리기에 보일 이름.
	 * @param { string } name - 지형 물체의 이름.
	 * @param { Function } edit - (TerrainData) => boolean. 자료의 레이어를 고치는 일.
	 * @param { object } nextData - 고친 문서.
	 * @param { object } [options] - 함께 바꾸는 것. (fileList 는 레이어의 그림, foliageChangeList 는 레이어 번호를 쓰는 뿌리기, change 의 것)
	 */
	changeTerrainLayers(label, name, edit, nextData, options = {}) {
		const data = this.readTerrainData(name);
		if (data === null) {
			return;
		}
		this.#endStroke();
		const values = readLayerValues(data);
		const terrainEdit = edit(data) ? this.#createTerrainEdit(joinScenePath("", this.#layout.findObject(name).terrain.file), data, "layers", null, values) : null;
		if (terrainEdit !== null) {
			this.#showTerrainEdit(data, "layers", undefined);
		}
		this.change(label, nextData, { ...options, terrainEdit: terrainEdit });
	}

	//==============================================================================
	// 지형 자료를 통째로 바꾸기. (해상도와 크기와 높이 범위, 심은 것은 새 땅에 맞춘다, 되돌리기 한 칸)
	// - 되돌리기는 두 자료의 객체를 맞바꾼다. 앞서 한 붓질의 되돌리기가 그 객체를 고치기 때문이다.
	//==============================================================================
	/**
	 * @param { string } label - 되돌리기에 보일 이름.
	 * @param { string } name - 지형 물체의 이름.
	 * @param { TerrainData } terrainData - 새 자료.
	 */
	changeTerrainData(label, name, terrainData) {
		this.#endStroke();
		const previousData = this.readTerrainData(name);
		if (previousData === null || !this.#scene.findObject(name).setTerrainData(terrainData)) {
			return;
		}
		const stroke = { data: terrainData, kind: "data", foliageTable: new System.Map() };
		this.#fitFoliage(stroke, undefined);
		this.#recordTerrainEdit(label, this.#createTerrainEdit(joinScenePath("", this.#layout.findObject(name).terrain.file), terrainData, "data", null, readDataValues(previousData)), stroke);
	}

	#createTerrainEdit(path, data, kind, region, values) {
		const entry = this.#readEditedEntry(path);
		this.#editVersionCount += 1;
		const terrainEdit = { path: path, data: data, kind: kind, region: region, values: values, versionBefore: entry.version, versionAfter: this.#editVersionCount };
		this.#markFileEdited(path, data, terrainEdit.versionAfter);
		return terrainEdit;
	}

	//==============================================================================
	// 되돌리기에 둔 지형 값을 지금 값과 맞바꾸기. (다시 하기도 같은 일이다)
	//==============================================================================
	#swapTerrainEdit(terrainEdit, isUndone) {
		if (terrainEdit === null) {
			return;
		}
		const { path, data, kind, region, values } = terrainEdit;
		if (kind === "heights") {
			terrainEdit.values = data.readHeights(region);
			data.writeHeights(region, values);
		}
		else if (kind === "weights") {
			terrainEdit.values = data.readWeights(region);
			data.writeWeights(region, values);
		}
		else if (kind === "holes") {
			terrainEdit.values = data.readHoles(region);
			data.writeHoles(region, values);
		}
		else if (kind === "layers") {
			terrainEdit.values = readLayerValues(data);
			data.setLayerCount(values.layerCount);
			data.getWeights().set(values.weights);
		}
		else {
			terrainEdit.values = readDataValues(data);
			terrainEdit.data = values.data;
		}
		this.#markFileEdited(path, terrainEdit.data, isUndone ? terrainEdit.versionBefore : terrainEdit.versionAfter);
		if (kind === "data") {
			this.#showTerrainData(path, data, terrainEdit.data);
		}
		else {
			this.#showTerrainEdit(data, kind, kind === "layers" ? undefined : region);
		}
	}

	//==============================================================================
	// 바꿔 끼운 자료를 화면에 옮기기. (지운 지형을 되살려 다시 읽는 중이면 다 읽은 뒤에)
	//==============================================================================
	#showTerrainData(path, previousData, terrainData) {
		const sceneObject = this.#findTerrainObject(previousData);
		if (sceneObject !== null) {
			sceneObject.setTerrainData(terrainData);
			return;
		}
		this.waitUntilIdle().then(() => {
			const object = readList(this.#data, "objects").find((entry) => entry.terrain !== undefined && joinScenePath("", entry.terrain.file) === path && this.readTerrainData(entry.name) !== null);
			if (object !== undefined) {
				this.#scene.findObject(object.name).setTerrainData(terrainData);
				this.#changedEvent("data");
			}
		});
	}

	#findTerrainObject(data) {
		const object = readList(this.#data, "objects").find((entry) => entry.terrain !== undefined && this.readTerrainData(entry.name) === data);
		return object !== undefined ? this.#scene.findObject(object.name) : null;
	}

	#readEditedEntry(path) {
		let entry = this.#editedFileTable.get(path);
		if (entry === undefined) {
			entry = { data: null, isStale: false, version: 0, savedVersion: this.#madeFileSet.has(path) ? -1 : 0 };
			this.#editedFileTable.set(path, entry);
		}
		return entry;
	}

	#markFileEdited(path, data, version) {
		const entry = this.#readEditedEntry(path);
		entry.data = data;
		entry.isStale = true;
		entry.version = version;
		if (version !== entry.savedVersion) {
			this.#madeFileSet.add(path);
		}
		else {
			this.#madeFileSet.delete(path);
		}
	}

	//==============================================================================
	// 고친 지형 자료를 화면에 옮기기. (같은 자료를 쓰는 지형은 엔진이 함께 옮긴다)
	//==============================================================================
	#showTerrainEdit(data, kind, region) {
		if (kind === "heights") {
			this.#terrainRevisionTable.set(data, this.getTerrainRevision(data) + 1);
		}
		const sceneObject = this.#findTerrainObject(data);
		if (sceneObject === null) {
			return; // 다시 읽는 중이면 고친 자료를 그대로 이어 쓴다.
		}
		if (kind === "heights") {
			sceneObject.updateTerrainHeights(region);
		}
		else if (kind === "holes") {
			sceneObject.updateTerrainHoles(region);
		}
		else {
			sceneObject.updateTerrainWeights(region);
		}
	}

	//==============================================================================
	// 물체의 지형 자료. (지형이 아니거나 아직 읽는 중이면 null)
	//==============================================================================
	readTerrainData(name) {
		const sceneObject = this.#scene !== null ? this.#scene.findObject(name) : null;
		return sceneObject !== null && sceneObject.getTerrain() !== null ? sceneObject.getTerrainData() : null;
	}

	//==============================================================================
	// 지형의 높이를 고친 횟수. (높이에서 지은 것이 낡았는지 볼 때)
	//==============================================================================
	getTerrainRevision(data) {
		const revision = this.#terrainRevisionTable.get(data);
		return revision !== undefined ? revision : 0;
	}

	//==============================================================================
	// 끄는 동안의 고치기.
	//==============================================================================
	/**
	 * @param { string | null } [label] - 다른 고치기가 끼어들어 끝날 때 되돌리기에 보일 이름. (없으면 끼어든 고치기의 이름)
	 * @returns { object } 끌기를 시작한 때의 문서. (이미 끄는 중이면 그 시작)
	 */
	beginInteraction(label = null) {
		if (this.#interaction === null) {
			this.#endStroke();
			this.#interaction = { data: this.#data, selection: this.#selection, label: label };
		}
		return this.#interaction.data;
	}

	//==============================================================================
	// 다른 고치기가 들어와 끌기 끝내기. (끌던 것까지가 되돌리기 한 칸)
	//==============================================================================
	#endInteraction(label) {
		if (this.#interaction !== null) {
			this.#interruptCount += 1;
			this.commitInteraction(this.#interaction.label !== null ? this.#interaction.label : label);
		}
	}

	//==============================================================================
	// 끌기나 붓질을 다른 고치기가 끝낸 횟수. (시작할 때와 달라졌으면 끌던 쪽은 그만둔다)
	//==============================================================================
	getInterruptCount() {
		return this.#interruptCount;
	}

	isInteracting() {
		return this.#interaction !== null;
	}

	preview(nextData, selection = this.#selection) {
		if (this.#interaction === null) {
			return; // 다른 고치기가 끝낸 끌기의 남은 움직임이다. 그때의 문서에서 지은 것이라 받으면 사이의 고치기가 사라진다.
		}
		this.#selection = selection;
		if (nextData !== this.#data) {
			this.#setData(nextData);
		}
	}

	commitInteraction(label) {
		const interaction = this.#interaction;
		this.#interaction = null;
		if (interaction === null || interaction.data === this.#data) {
			return;
		}
		this.#pushHistory({ label: label, before: interaction.data, after: this.#data, selectionBefore: interaction.selection, selectionAfter: this.#selection, isView: false, mergeKey: null, fileList: [], terrainEdit: null, foliageEditList: [] });
		this.#changedEvent("data");
	}

	cancelInteraction() {
		const interaction = this.#interaction;
		this.#interaction = null;
		if (interaction !== null) {
			this.#selection = interaction.selection;
			this.#setData(interaction.data);
		}
	}

	//==============================================================================
	// 되돌리기와 다시 하기.
	//==============================================================================
	canUndo() {
		return this.#historyIndex > 0;
	}

	canRedo() {
		return this.#historyIndex < this.#history.length;
	}

	getUndoLabel() {
		return this.canUndo() ? this.#history[this.#historyIndex - 1].label : "";
	}

	getRedoLabel() {
		return this.canRedo() ? this.#history[this.#historyIndex].label : "";
	}

	undo() {
		if (this.#terrainStroke !== null || this.#foliageStroke !== null || this.#interaction !== null) {
			this.#interruptCount += 1;
		}
		if (this.#terrainStroke !== null) {
			this.cancelTerrainStroke();
			return;
		}
		if (this.#foliageStroke !== null) {
			this.cancelFoliageStroke();
			return;
		}
		if (this.#interaction !== null) {
			this.cancelInteraction();
			return;
		}
		if (!this.canUndo()) {
			return;
		}
		this.#historyIndex -= 1;
		const entry = this.#history[this.#historyIndex];
		this.#selection = entry.selectionBefore;
		this.#swapTerrainEdit(entry.terrainEdit, true);
		this.#swapFoliageEdits(entry.foliageEditList, true);
		this.#writeFiles(entry.fileList.map(({ path, before }) => [path, before]));
		this.#setData(entry.before);
	}

	redo() {
		if (this.#interaction !== null || this.#terrainStroke !== null || this.#foliageStroke !== null || !this.canRedo()) {
			return;
		}
		const entry = this.#history[this.#historyIndex];
		this.#historyIndex += 1;
		this.#selection = entry.selectionAfter;
		this.#swapTerrainEdit(entry.terrainEdit, false);
		this.#swapFoliageEdits(entry.foliageEditList, false);
		this.#writeFiles(entry.fileList.map(({ path, after }) => [path, after]));
		this.#setData(entry.after);
	}

	//==============================================================================
	// 저장하지 않은 고치기가 있는지. (보는 카메라만 옮긴 것은 치지 않는다, 지은 파일을 쓰지 않은 것은 친다)
	//==============================================================================
	isDirty() {
		if (this.#savedIndex < 0 || this.#filterUsedFiles(this.#madeFileSet).length > 0) {
			return true;
		}
		const [start, end] = this.#savedIndex < this.#historyIndex ? [this.#savedIndex, this.#historyIndex] : [this.#historyIndex, this.#savedIndex];
		return this.#history.slice(start, end).some((entry) => !entry.isView);
	}

	//==============================================================================
	// 저장할 때를 적어 두기. (쓸 글과 바이트를 읽기 바로 앞에, 끄던 것은 여기서 끝낸다)
	//==============================================================================
	/**
	 * @returns { object } markSaved 와 markFilesSaved 에 줄 표.
	 */
	createSaveMark() {
		this.#endInteraction("save");
		this.#endStroke();
		const entry = this.#historyIndex > 0 ? this.#history[this.#historyIndex - 1] : null;
		if (entry !== null) {
			entry.mergeKey = null; // 쓰는 사이 고친 것이 저장한 칸에 합쳐지지 않게.
		}
		return {
			scene: this.#scene, entry: entry, droppedHistoryCount: this.#droppedHistoryCount, fileTable: new System.Map(this.#fileTable),
			versionTable: new System.Map(System.Array.from(this.#editedFileTable, ([path, editedEntry]) => [path, editedEntry.version])),
		};
	}

	/**
	 * @param { object } [mark] - 저장한 때. (createSaveMark, 없으면 지금)
	 * @returns { boolean } 그때의 씬이 그대로 열려 있는지. (쓰는 사이 다른 씬을 열었으면 아무것도 하지 않고 false)
	 */
	markSaved(mark = this.createSaveMark()) {
		if (mark.scene !== this.#scene) {
			return false;
		}
		if (mark.entry === null) {
			this.#savedIndex = mark.droppedHistoryCount === this.#droppedHistoryCount ? 0 : -1;
		}
		else {
			const index = this.#history.indexOf(mark.entry);
			this.#savedIndex = index >= 0 ? index + 1 : -1;
		}
		this.#changedEvent("data");
		return true;
	}

	//==============================================================================
	// 도구가 짓거나 고치고 아직 디스크에 쓰지 않은 파일. (프리팹, 그리고 씬이 쓰는 지형과 그 그림)
	//==============================================================================
	getMadeFileList() {
		return this.#filterUsedFiles(new System.Set([...this.#madeFileSet, ...this.#bundledFileSet]));
	}

	//==============================================================================
	// 짓거나 고치고 아직 디스크에 쓰지 않은 것만. (도구에 들어 있던 그대로인 것은 뺀다)
	//==============================================================================
	getUnsavedFileList() {
		return this.#filterUsedFiles(this.#madeFileSet);
	}

	#filterUsedFiles(pathSet) {
		const pathList = System.Array.from(pathSet);
		if (pathList.every((path) => PREFAB_FILE_PATTERN.test(path))) {
			return pathList;
		}
		const usedTable = this.readFileTable();
		const heldTable = this.readPrefabFileTable(this.getFilePathList()); // 놓은 것을 지운 프리팹도 파일은 남는다.
		return pathList.filter((path) => PREFAB_FILE_PATTERN.test(path) || usedTable.has(path) || heldTable.has(path));
	}

	//==============================================================================
	// 프리팹 파일들이 쓰는 파일. (씬에 놓지 않은 것도, 프리팹이 아닌 경로는 거른다, 경로 → 갈래)
	//==============================================================================
	readPrefabFileTable(pathList) {
		return readWholeFileTable({ objects: pathList.filter((path) => PREFAB_FILE_PATTERN.test(path)).map((path) => ({ prefab: path })) }, this.readPrefab);
	}

	//==============================================================================
	// 도구에 들어 있어 디스크에는 없는 파일 알리기. (시작 틀의 지형과 그림, 저장할 때 함께 쓰지만 고친 것으로 치지는 않는다)
	//==============================================================================
	setBundledFiles(pathList) {
		this.#bundledFileSet = new System.Set(pathList);
	}

	/**
	 * @param { Array<string> } pathList - 디스크에 쓴 파일.
	 * @param { object } [mark] - 저장한 때. (createSaveMark, 없으면 지금)
	 */
	markFilesSaved(pathList, mark = null) {
		if (mark !== null && mark.scene !== this.#scene) {
			return;
		}
		for (const path of pathList) {
			this.#bundledFileSet.delete(path);
			const entry = this.#editedFileTable.get(path);
			if (entry !== undefined) {
				entry.savedVersion = mark === null ? entry.version : (mark.versionTable.has(path) ? mark.versionTable.get(path) : 0);
			}
			// 쓰는 사이 또 고쳤으면 아직 저장하지 않은 파일이다.
			if (mark === null || (entry !== undefined ? entry.version === entry.savedVersion : this.#fileTable.get(path) === mark.fileTable.get(path))) {
				this.#madeFileSet.delete(path);
			}
		}
		this.#changedEvent("data");
	}

	//==============================================================================
	// 여는 일의 한 부분으로 고치기. (되돌리기에 남지 않고, 열 때의 값이 된다)
	//==============================================================================
	amend(nextData) {
		this.#originalData = nextData;
		this.#setData(nextData);
	}

	//==============================================================================
	// 고른 것. (번호표: object:이름, camera:이름, light:번호, probe:번호, material:이름)
	//==============================================================================
	getSelection() {
		return this.#selection;
	}

	setSelection(selection) {
		if (selection.length === this.#selection.length && selection.every((id, index) => id === this.#selection[index])) {
			return;
		}
		this.#selection = selection;
		this.#changedEvent("selection");
	}

	getSelectedObjectNameList() {
		return this.#selection.filter((id) => id.startsWith("object:")).map((id) => id.slice(7));
	}

	//==============================================================================
	// 애셋 파일 더하기. (같은 이름의 다른 파일이면 번호를 붙인다)
	//==============================================================================
	/**
	 * @param { string } path - 바라는 경로.
	 * @param { Uint8Array } bytes - 바이트.
	 * @returns { string } 담은 경로.
	 */
	addFile(path, bytes) {
		const madePath = this.makeFilePath(path, bytes);
		this.setFile(madePath, bytes);
		return madePath;
	}

	//==============================================================================
	// 겹치지 않는 파일의 경로. (bytes 와 같은 것이 이미 있으면 그 경로)
	//==============================================================================
	makeFilePath(path, bytes = null) {
		const key = joinScenePath("", path);
		const suffixIndex = key.toLowerCase().endsWith(SCENE_FILE_SUFFIX) ? key.length - SCENE_FILE_SUFFIX.length : key.lastIndexOf(".");
		let madeKey = key;
		for (let number = 2; this.#fileTable.has(madeKey) && (bytes === null || !isSameBytes(this.#fileTable.get(madeKey), bytes)); ++number) {
			madeKey = `${key.slice(0, suffixIndex)} ${number}${key.slice(suffixIndex)}`;
		}
		return madeKey;
	}

	//==============================================================================
	// 새로 짓는 파일의 경로. (앞에 열었던 씬의 파일과는 이름이 같아도 된다)
	// - 이 씬이 쓰거나 한 번이라도 쓴 경로는 피한다. 되돌리기와 엔진이 앞 파일을 그 이름으로 쥐고 있다.
	//==============================================================================
	makeNewFilePath(path) {
		const usedTable = this.readFileTable();
		const originalTable = readFileTable(this.#originalData);
		const suffixIndex = path.lastIndexOf(".");
		let madePath = path;
		for (let number = 2; usedTable.has(madePath) || originalTable.has(madePath) || this.#engineBytesTable.has(madePath) || this.#editedFileTable.has(madePath); ++number) {
			madePath = `${path.slice(0, suffixIndex)} ${number}${path.slice(suffixIndex)}`;
		}
		return madePath;
	}

	setFile(path, bytes) {
		if (PREFAB_FILE_PATTERN.test(path)) {
			this.#writePrefabFile(path, bytes);
		}
		else {
			this.#fileTable.set(path, bytes);
			if (this.#missingFileSet.delete(path)) {
				this.#projectionCache = new System.WeakMap();
				this.#synchronize();
			}
		}
		this.#changedEvent("files");
	}

	//==============================================================================
	// 되돌리기에 든 파일 쓰기. (null 이면 지운다)
	//==============================================================================
	#writeFiles(entryList) {
		const readFolder = (path) => path.slice(0, path.lastIndexOf("/") + 1);
		const changedFolderSet = new System.Set(entryList.filter(([path, bytes]) => this.#fileTable.get(path) !== bytes).map(([path]) => readFolder(path)));
		for (const [path, bytes] of entryList) {
			if (PREFAB_FILE_PATTERN.test(path)) {
				this.#writePrefabFile(path, bytes);
			}
			else {
				this.#writePlainFile(path, bytes);
			}
			const editedEntry = this.#editedFileTable.get(path);
			if (bytes !== null && (editedEntry === undefined || editedEntry.version !== editedEntry.savedVersion)) {
				this.#madeFileSet.add(path);
			}
			else {
				this.#madeFileSet.delete(path);
			}
			this.#changedEvent("files");
		}
		// 모두 쓴 뒤에 한 번만 다시 읽힌다. (부르는 쪽이 이어서 문서를 옮긴다)
		for (const section of [SceneSection3D.lightmap, SceneSection3D.lightProbes]) {
			const file = this.#appliedData[section];
			if (typeof file === "string" && changedFolderSet.has(readFolder(file))) {
				this.#staleSectionSet.add(section);
			}
		}
	}

	//==============================================================================
	// 지은 지형 파일과 그림 하나를 넣거나 지우기. (쓰는 물체는 함께 바뀌는 문서에 있다)
	//==============================================================================
	#writePlainFile(path, bytes) {
		if (bytes === null) {
			this.#fileTable.delete(path);
			return;
		}
		this.#fileTable.set(path, bytes);
		this.#missingFileSet.delete(path);
		const engineBytes = this.#engineBytesTable.get(path);
		if (engineBytes !== undefined && engineBytes !== bytes && this.#scene !== null) {
			this.#scene.setFileBytes(path, bytes); // 같은 이름의 앞 파일을 이어 쓰지 않게 한다. (같은 바이트를 다시 넣을 때는 붓으로 고친 자료를 이어 쓴다)
			this.#editedFileTable.delete(path);
		}
		this.#engineBytesTable.set(path, bytes);
	}

	//==============================================================================
	// 프리팹 파일 하나를 넣거나 바꾸거나 지우고, 놓인 자리를 갈아 끼우기.
	//==============================================================================
	#writePrefabFile(path, bytes) {
		const scene = this.#scene;
		const previousBytes = this.#fileTable.get(path);
		if (bytes === null) {
			this.#fileTable.delete(path); // 쓰는 물체는 함께 되돌리는 문서에서 빠진다.
			return;
		}
		this.#fileTable.set(path, bytes);
		this.#missingFileSet.delete(path);
		for (const innerPath of readWholeFileTable({ objects: [{ prefab: path }] }, this.readPrefab).keys()) {
			if (!this.#fileTable.has(innerPath)) {
				this.#missingFileSet.add(innerPath);
			}
		}
		this.#projectionCache = new System.WeakMap();
		if (scene === null) {
			return;
		}
		// 없는 파일을 쓰게 됐으면 먼저 빼고, 있게 됐으면 새 파일을 읽힌 뒤에 넣는다.
		const isBroken = this.#isPrefabBroken(path, this.#missingFileSet, this.#fileTable);
		if (isBroken) {
			this.#synchronize();
		}
		this.#watch([scene.reloadPrefab(path), scene.reloadPrefab(composeUnlitPath(path))], (error) => {
			if (previousBytes !== undefined && this.#fileTable.get(path) === bytes) {
				this.#fileTable.set(path, previousBytes); // 엔진은 앞의 모습 그대로다.
			}
			this.#errorEvent(error);
		}, true);
		if (!isBroken) {
			this.#synchronize();
		}
	}

	//==============================================================================
	// 맡긴 일이 끝나기를 기다렸다 알리기.
	//==============================================================================
	#watch(promiseList, failEvent, isModelChanged) {
		const scene = this.#scene;
		const settledPromise = System.Promise.allSettled(promiseList).then((resultList) => {
			if (isModelChanged && scene === this.#scene) {
				this.#changedEvent("model"); // 모델을 다 읽어 클립과 치수를 알 수 있다.
			}
			const failure = resultList.find((result) => result.status === "rejected");
			if (failure !== undefined && scene === this.#scene) {
				failEvent(failure.reason);
			}
		});
		this.#idlePromise = System.Promise.all([this.#idlePromise, settledPromise]).then(() => {});
	}

	//==============================================================================
	// 모델 다시 읽기. (모델이 찾던 텍스처를 뒤늦게 받았을 때)
	//==============================================================================
	reloadModel(path) {
		this.#scene.setFileBytes(path, this.getFileBytes(path));
		for (const isMissing of [true, false]) {
			if (isMissing) {
				this.#missingFileSet.add(path);
			}
			else {
				this.#missingFileSet.delete(path);
			}
			this.#projectionCache = new System.WeakMap();
			this.#synchronize();
		}
	}

	//==============================================================================
	// 파일의 바이트. (붓으로 고친 지형과 뿌리기는 지금 자료에서 새로 짓는다, 없으면 null)
	//==============================================================================
	getFileBytes(path) {
		const key = joinScenePath("", path);
		const editedEntry = this.#editedFileTable.get(key);
		if (editedEntry !== undefined && editedEntry.isStale && this.#fileTable.has(key)) {
			this.#fileTable.set(key, editedEntry.data.writeBytes());
			editedEntry.isStale = false;
		}
		const bytes = this.#fileTable.get(key);
		return bytes !== undefined ? bytes : null;
	}

	getFilePathList() {
		return System.Array.from(this.#fileTable.keys());
	}

	//==============================================================================
	// 보기 방식. (문서는 그대로 두고 엔진에 옮길 때만 바꾼다)
	//==============================================================================
	getViewMode() {
		return this.#viewMode;
	}

	setViewMode(viewMode) {
		if (viewMode === this.#viewMode) {
			return;
		}
		this.#viewMode = viewMode;
		this.#projectionCache = new System.WeakMap();
		this.#synchronize();
	}

	//==============================================================================
	// 그릴 카메라 정하기. (settings 가 null 이면 문서의 카메라 name 으로 본다)
	//==============================================================================
	setDrawCamera(name, settings) {
		if (settings !== null) {
			this.#scene.setCameraSettings(VIEW_CAMERA_NAME, settings);
			this.#scene.setActiveCamera(VIEW_CAMERA_NAME);
		}
		else {
			const nameList = this.#scene.getCameraNameList();
			if (nameList.includes(VIEW_CAMERA_NAME)) {
				this.#scene.removeCamera(VIEW_CAMERA_NAME);
			}
			if (name !== null && nameList.includes(name) && this.#scene.getActiveCameraName() !== name) {
				this.#scene.setActiveCamera(name);
			}
		}
	}

	//==============================================================================
	// 맡긴 읽기가 다 끝날 때까지.
	//==============================================================================
	async waitUntilIdle() {
		let promise = null;
		while (promise !== this.#idlePromise) {
			promise = this.#idlePromise;
			await promise;
		}
	}

	#setData(nextData) {
		this.#data = nextData;
		this.#layout.setData(nextData);
		this.#synchronize();
		this.#changedEvent("data");
	}

	//==============================================================================
	// 엔진에 줄 문서. (없는 파일을 빼고 보기 방식에 맞춘다, 바꿀 것이 없는 물체는 같은 객체 그대로)
	//==============================================================================
	#projectData(data, missingFileSet, fileTable, cache) {
		const isUnlit = this.#viewMode === ViewMode.unlit;
		if (missingFileSet.size === 0 && !isUnlit) {
			return data;
		}
		const project = (item, convert) => {
			let projected = cache.get(item);
			if (projected === undefined) {
				projected = convert(item);
				cache.set(item, projected);
			}
			return projected;
		};
		const strippedFileSet = new System.Set(missingFileSet);
		if (missingFileSet.size > 0) {
			new System.Set(readList(data, "objects").map((object) => object.prefab)).forEach((path) => {
				if (path !== undefined && this.#isPrefabBroken(path, missingFileSet, fileTable)) {
					strippedFileSet.add(joinScenePath("", path));
				}
			});
		}
		const projectObject = (object) => {
			const stripped = stripMissingModel(object, strippedFileSet);
			return isUnlit ? createUnlitObject(stripped) : stripped;
		};
		const projectMaterial = (material) => {
			const stripped = stripMissingTextures(material, missingFileSet);
			return isUnlit ? createUnlitMaterial(stripped) : stripped;
		};
		let result = stripMissingSections(data, missingFileSet);
		result = { ...result, objects: readList(data, "objects").map((object) => project(object, projectObject)), materials: readList(data, "materials").map((material) => project(material, projectMaterial)) };
		if (isUnlit) {
			result.materials.push(FOLLOWED_UNLIT_MATERIAL);
			result.postProcess = { sampleCount: 4, depthBits: 24, toneMapping: "linear", bloom: { isEnabled: false }, fxaa: { isEnabled: true } };
			delete result.shadow;
			delete result.fog;
			delete result.screenOutline;
		}
		return result;
	}

	//==============================================================================
	// 문서를 엔진에 옮기기. (앞에 옮긴 것과 다른 칸만)
	//==============================================================================
	#synchronize() {
		const scene = this.#scene;
		if (scene === null) {
			return;
		}
		const from = this.#appliedData;
		const to = this.#projectData(this.#data, this.#missingFileSet, this.#fileTable, this.#projectionCache);
		if (from === to && this.#staleSectionSet.size === 0) {
			return;
		}
		this.#appliedData = to;
		const failedData = this.#data;
		const promiseList = [];
		try {
			// 카메라와 반사 프로브는 달릴 물체가 있어야 하므로 물체 뒤에 옮긴다.
			const sectionList = System.Object.values(SceneSection3D);
			this.#applySections(scene, from, to, sectionList.filter((section) => section !== SceneSection3D.reflectionProbes), promiseList);
			this.#applyMaterials(scene, from, to, promiseList);
			this.#applyObjects(scene, from, to, promiseList);
			this.#removeMaterials(scene, from, to);
			this.#applyCameras(scene, from, to);
			this.#applySections(scene, from, to, [SceneSection3D.reflectionProbes], promiseList);
		}
		catch (error) {
			promiseList.push(System.Promise.reject(error));
		}
		if (promiseList.length === 0) {
			return;
		}
		const readModelPath = (object) => object.model !== undefined ? object.model : (object.foliage !== undefined ? System.JSON.stringify([object.foliage.file, object.foliage.types]) : (object.terrain !== undefined ? object.terrain.file : object.prefab));
		const appliedModelTable = new System.Map(from.objects !== to.objects ? readList(from, "objects").map((object) => [object.name, readModelPath(object)]) : []);
		const isModelChanged = from.objects !== to.objects && readList(to, "objects").some((object) => readModelPath(object) !== undefined && appliedModelTable.get(object.name) !== readModelPath(object));
		this.#watch(promiseList, (error) => this.#recover(error, failedData), isModelChanged);
	}

	#applySections(scene, from, to, sectionList, promiseList) {
		if (from.name !== to.name) {
			scene.setName(to.name !== undefined ? to.name : "");
		}
		if (from.navigation !== to.navigation) {
			scene.setNavigationSettings(null);
			if (to.navigation !== undefined && to.navigation !== null) {
				scene.setNavigationSettings(to.navigation);
			}
		}
		if (from.lightBaking !== to.lightBaking) {
			scene.setLightBakingSettings(null);
			if (to.lightBaking !== undefined && to.lightBaking !== null) {
				scene.setLightBakingSettings(to.lightBaking);
			}
		}
		for (const section of sectionList) {
			const isStale = this.#staleSectionSet.delete(section);
			if (from[section] === to[section]) {
				if (isStale && typeof to[section] === "string") {
					promiseList.push(scene.setSettings(section, to[section]));
				}
				continue;
			}
			if (to[section] === undefined || to[section] === null) {
				promiseList.push(scene.setSettings(section, null));
				continue;
			}
			const isRecord = typeof to[section] === "object" && !System.Array.isArray(to[section]);
			const difference = isRecord ? readDifference(from[section], to[section]) : to[section];
			if (difference !== null || from[section] === undefined || from[section] === null) {
				promiseList.push(scene.setSettings(section, difference !== null ? difference : {}));
			}
		}
	}

	#applyCameras(scene, from, to) {
		if (from.cameras === to.cameras) {
			return;
		}
		const fromTable = new System.Map(readList(from, "cameras").map((camera) => [camera.name, camera]));
		const toNameSet = new System.Set(readList(to, "cameras").map((camera) => camera.name));
		const keptNameSet = new System.Set(scene.getCameraNameList()); // 달려 있던 물체를 빼며 엔진이 같이 뺀 것은 통째로 다시 건다.
		for (const name of fromTable.keys()) {
			if (!toNameSet.has(name)) {
				scene.removeCamera(name);
			}
		}
		for (const camera of readList(to, "cameras")) {
			const difference = readDifference(keptNameSet.has(camera.name) ? fromTable.get(camera.name) : undefined, camera);
			if (difference !== null) {
				scene.setCameraSettings(camera.name, difference);
			}
		}
	}

	#applyMaterials(scene, from, to, promiseList) {
		if (from.materials === to.materials) {
			return;
		}
		const fromTable = new System.Map(readList(from, "materials").map((material) => [material.name, material]));
		for (const [name, newName] of readRenamedTable(from, to, "materials")) {
			scene.renameMaterial(name, newName); // 쓰는 물체의 칸까지 따라 바뀐다.
			fromTable.set(newName, fromTable.get(name));
			fromTable.delete(name);
		}
		for (const material of readList(to, "materials")) {
			const difference = readDifference(fromTable.get(material.name), material);
			if (difference !== null) {
				promiseList.push(scene.setMaterialSettings(material.name, difference));
			}
		}
	}

	#removeMaterials(scene, from, to) {
		if (from.materials === to.materials) {
			return;
		}
		const toNameSet = new System.Set(readList(to, "materials").map((material) => material.name));
		const renamedTable = readRenamedTable(from, to, "materials");
		for (const material of readList(from, "materials")) {
			if (!toNameSet.has(material.name) && !renamedTable.has(material.name)) {
				scene.removeMaterial(material.name);
			}
		}
	}

	//==============================================================================
	// 물체 옮기기. (이름으로 견줘 이름만 바뀐 것, 더한 것, 바뀐 것, 뺀 것, 차례를 저마다 한 번에)
	// - 뺄 물체는 맨 뒤에 뺀다. 그 아래에 있던 남는 물체가 새 부모를 먼저 찾게. (부모를 빼면 자식도 같이 빠진다)
	// - 물체를 빼며 다른 것으로 바꾸면 (프리팹 만들기와 풀기) 다 읽을 때까지 앞 화면을 둔다.
	//==============================================================================
	#applyObjects(scene, from, to, promiseList) {
		const fromList = readList(from, "objects");
		const toList = readList(to, "objects");
		if (fromList === toList) {
			return;
		}
		const renamedTable = readRenamedTable(from, to, "objects");
		renamedTable.forEach((newName, name) => scene.renameObject(name, newName));
		const renamedMaterialTable = readRenamedTable(from, to, "materials");
		// 이름을 바꾸며 엔진이 따라 고친 칸은 앞 문서에도 고쳐 두고 견준다.
		const isRenamed = renamedTable.size > 0 || renamedMaterialTable.size > 0;
		const appliedTable = new System.Map(fromList.map((object) => isRenamed ? renameReferences(object, renamedTable, renamedMaterialTable) : object).map((object) => [object.name, object]));
		const toNameSet = new System.Set(toList.map((object) => object.name));
		const removedNameList = System.Array.from(appliedTable.keys()).filter((name) => !toNameSet.has(name));
		const addedList = toList.filter((object) => !appliedTable.has(object.name));
		if (addedList.length > 0) {
			promiseList.push(scene.addObjectList(addedList));
		}
		const isLightmapped = typeof to.lightmap === "string";
		const settingsList = [];
		let isSourceChanged = addedList.length > 0;
		for (const object of toList) {
			const applied = appliedTable.get(object.name);
			const difference = applied !== undefined ? readDifference(applied, object) : null;
			if (difference === null) {
				continue;
			}
			// 돌고 있는 클립의 시각은 고치기에 들지 않는다. (다른 것을 되돌릴 때 앞으로 뛰지 않게)
			const animation = difference.animation;
			if (animation !== undefined && animation !== null && applied.animation !== undefined && animation.time === undefined && animation.clip === undefined) {
				animation.time = readRunningTime(scene.findObject(object.name), applied.animation, object.animation);
			}
			isSourceChanged = isSourceChanged || difference.mesh !== undefined || difference.model !== undefined || difference.prefab !== undefined;
			settingsList.push({ ...difference, name: object.name });
		}
		for (const newName of renamedTable.values()) {
			if (isLightmapped && toNameSet.has(newName) && toList.find((object) => object.name === newName).lightmapName === undefined) {
				settingsList.push({ name: newName, lightmapName: null }); // 엔진이 구울 때의 이름을 적어 두었어도 문서를 따른다.
			}
		}
		if (settingsList.length > 0) {
			promiseList.push(scene.setObjectSettingsList(settingsList));
		}
		if (removedNameList.length > 0) {
			scene.removeObjectList(removedNameList);
		}
		const keptNameList = [...System.Array.from(appliedTable.keys()).filter((name) => toNameSet.has(name)), ...addedList.map((object) => object.name)];
		if (toList.some((object, index) => object.name !== keptNameList[index])) {
			scene.reorderObjectList(toList.map((object) => object.name));
		}
		if (removedNameList.length > 0 && isSourceChanged) {
			this.#frozenCount += 1;
			System.Promise.allSettled(promiseList).then(() => {
				this.#frozenCount -= 1;
			});
		}
	}

	//==============================================================================
	// 옮기지 못한 고치기 물리기. (읽지 못하는 모델 같은 것, 엔진의 지금 상태에서 앞 문서로 맞춘다)
	//==============================================================================
	/**
	 * @param { Error } error - 까닭.
	 * @param { object } failedData - 옮기지 못한 문서.
	 */
	#recover(error, failedData) {
		const engineData = System.JSON.parse(this.#scene.toJsonText());
		engineData.cameras = readList(engineData, "cameras").filter((camera) => camera.name !== VIEW_CAMERA_NAME);
		this.#appliedData = engineData;
		if (this.#interaction !== null && !this.#history.some((entry) => entry.after === failedData)) {
			this.#interruptCount += 1;
			this.cancelInteraction();
		}
		else {
			this.#endInteraction(null);
			this.#endStroke();
			const index = this.#history.slice(0, this.#historyIndex).findIndex((entry) => entry.after === failedData);
			if (index >= 0) {
				this.#dropHistoryEntry(index);
			}
			else if (this.#data !== failedData) {
				this.#setData(this.#data); // 실패한 사이 고친 것을 엔진의 지금 상태에서 다시 맞춘다.
			}
		}
		this.#errorEvent(error);
	}

	//==============================================================================
	// 옮기지 못한 되돌리기 칸 하나 빼기. (읽는 사이 이어 고친 것은 남긴다)
	// - 지형과 뿌리기의 값이 든 칸이나 뒤의 칸이 같은 파일을 또 바꾼 칸은 가운데서 뺄 수 없어, 그 뒤까지 물린다.
	//==============================================================================
	#dropHistoryEntry(index) {
		const dropped = this.#history[index];
		const laterPathSet = new System.Set(this.#history.slice(index + 1).flatMap((entry) => entry.fileList.map(({ path }) => path)));
		const isRebasable = index < this.#historyIndex - 1 && dropped.terrainEdit === null && dropped.foliageEditList.length === 0 && dropped.fileList.every(({ path }) => !laterPathSet.has(path));
		if (this.#savedIndex > index) {
			this.#savedIndex = -1; // 저장한 글에는 뺀 칸이 들어 있다.
		}
		if (!isRebasable) {
			while (this.#historyIndex > index) {
				this.#historyIndex -= 1;
				const entry = this.#history[this.#historyIndex];
				this.#swapTerrainEdit(entry.terrainEdit, true);
				this.#swapFoliageEdits(entry.foliageEditList, true);
				this.#writeFiles(entry.fileList.map(({ path, before }) => [path, before]));
			}
			this.#history.length = index;
			this.#selection = dropped.selectionBefore;
			this.#setData(dropped.before);
			return;
		}
		const rebasedTable = new System.Map();
		const rebase = (data) => {
			if (!rebasedTable.has(data)) {
				rebasedTable.set(data, rebaseData(data, dropped.after, dropped.before));
			}
			return rebasedTable.get(data);
		};
		this.#history = [...this.#history.slice(0, index), ...this.#history.slice(index + 1).map((entry) => ({ ...entry, before: rebase(entry.before), after: rebase(entry.after) }))];
		this.#historyIndex -= 1;
		this.#writeFiles(dropped.fileList.map(({ path, before }) => [path, before]));
		this.#setData(rebase(this.#data));
	}

	destroy() {
		if (this.#scene !== null) {
			this.#scene.destroy();
			this.#scene = null;
		}
	}
}


//==============================================================================
// 붓질 동안 바뀐 것을 모으는 자리. (크기가 비슷한 것끼리 먼저 합쳐, 오래 끌어도 프레임마다 전체를 다시 잇지 않는다)
//==============================================================================
class FoliageChangeStack {
	/** @private @type { Array<object> } */ #changeList;

	constructor() {
		this.#changeList = [];
	}

	add(change) {
		if (change === null) {
			return;
		}
		const changeList = this.#changeList;
		changeList.push(change);
		while (changeList.length > 1 && readChangeSize(changeList[changeList.length - 2]) <= readChangeSize(changeList[changeList.length - 1]) * 2) {
			const last = changeList.pop();
			changeList.push(FoliageData.uniteChanges(changeList.pop(), last));
		}
	}

	unite() {
		const united = this.#changeList.reduceRight((last, change) => FoliageData.uniteChanges(change, last), null);
		return united !== null && readChangeSize(united) > 0 ? united : null;
	}

	revert(data) {
		this.#changeList.slice().reverse().forEach((change) => data.revertChange(change));
		this.#changeList = [];
	}
}


//==============================================================================
// 전역 함수 목록.
//==============================================================================
//==============================================================================
// 고친 뒤에 이을 클립의 시각. (되풀이를 끄면 돌던 자리에서 이어 끝까지 간다)
//==============================================================================
function readRunningTime(sceneObject, previousAnimation, animation) {
	const time = sceneObject.getAnimationTime();
	const model = sceneObject.getModel();
	if (animation.isLoop !== false || previousAnimation.isLoop === false || model === null) {
		return time;
	}
	const clip = model.getAnimationList().find((entry) => animation.clip === undefined || entry.name === animation.clip);
	return clip !== undefined && clip.duration > 0 ? time % clip.duration : time;
}


//==============================================================================
// 문서에서 앞의 고치기 하나 빼기. (from 에서 to 로 되돌린 것을 그 뒤에 고친 문서에 옮긴다, 둘 다 고친 칸은 뒤의 것을 남긴다)
//==============================================================================
/**
 * @param { object } data - from 뒤에 더 고친 문서.
 * @param { object } from - 빼는 고치기의 뒤.
 * @param { object } to - 빼는 고치기의 앞.
 * @returns { object } 그 고치기가 없었을 때의 문서.
 */
function rebaseData(data, from, to) {
	const result = rebaseValues(data, from, to);
	for (const listName of ["objects", "materials", "cameras"]) {
		if (data[listName] === from[listName] || from[listName] === to[listName]) {
			continue;
		}
		const [fromTable, toTable] = [from, to].map((source) => new System.Map(readList(source, listName).map((item) => [item.name, item])));
		const itemList = readList(data, listName).filter((item) => !fromTable.has(item.name) || toTable.has(item.name)).map((item) => fromTable.has(item.name) ? rebaseValues(item, fromTable.get(item.name), toTable.get(item.name)) : item);
		const nameSet = new System.Set(itemList.map((item) => item.name));
		result[listName] = [...itemList, ...readList(to, listName).filter((item) => !fromTable.has(item.name) && !nameSet.has(item.name))];
	}
	// 빠진 물체에 딸렸던 것은 맨 위로 올린다.
	const objectNameSet = new System.Set(readList(result, "objects").map((object) => object.name));
	for (const listName of ["objects", "cameras", "reflectionProbes"]) {
		if (readList(result, listName).some((item) => item.parent !== undefined && !objectNameSet.has(item.parent))) {
			result[listName] = result[listName].map((item) => item.parent !== undefined && !objectNameSet.has(item.parent) ? writeValue(item, ["parent"], undefined) : item);
		}
	}
	return result;
}

function rebaseValues(value, from, to) {
	if (value === from) {
		return to;
	}
	const result = { ...value };
	for (const name of new System.Set([...System.Object.keys(from), ...System.Object.keys(to)])) {
		if (from[name] !== to[name] && isSameSceneValue(value[name], from[name])) {
			result[name] = to[name];
			if (to[name] === undefined) {
				delete result[name];
			}
		}
	}
	return result;
}

//==============================================================================
// 이름만 바뀐 것들. (같은 자리에서 앞 이름은 없어지고 새 이름이 생겼으며, 이름과 이름을 따라 바뀌는 칸 말고는 같은 것, 앞 이름 → 새 이름)
//==============================================================================
function readRenamedTable(from, to, listName) {
	const [fromList, toList] = [readList(from, listName), readList(to, listName)];
	const renamedTable = new System.Map();
	if (fromList.length !== toList.length) {
		return renamedTable;
	}
	const pairList = fromList.map((item, index) => [item, toList[index]]).filter(([item, toItem]) => item !== toItem && item.name !== toItem.name);
	if (pairList.length === 0) {
		return renamedTable;
	}
	const [fromNameSet, toNameSet] = [fromList, toList].map((list) => new System.Set(list.map((item) => item.name)));
	for (const [item, toItem] of pairList) {
		const isSame = System.Object.keys(readDifference(item, toItem)).every((name) => ["name", "parent", "material", "lightmapName", "lightmapNames"].includes(name));
		if (isSame && !toNameSet.has(item.name) && !fromNameSet.has(toItem.name)) {
			renamedTable.set(item.name, toItem.name);
		}
	}
	return renamedTable;
}

//==============================================================================
// 이름이 바뀐 물체와 재질을 가리키던 칸을 새 이름으로.
//==============================================================================
function renameReferences(object, objectTable, materialTable) {
	const result = { ...object };
	const rename = (container, name, table) => {
		if (table.has(container[name])) {
			container[name] = table.get(container[name]);
		}
	};
	rename(result, "name", objectTable);
	rename(result, "parent", objectTable);
	rename(result, "material", materialTable);
	if (System.Array.isArray(result.drawableMaterials)) {
		result.drawableMaterials = result.drawableMaterials.map((entry) => {
			const nextEntry = { ...entry };
			rename(nextEntry, "material", materialTable);
			return nextEntry;
		});
	}
	if (result.foliage !== undefined && objectTable.has(result.foliage.surface)) {
		result.foliage = { ...result.foliage, surface: objectTable.get(result.foliage.surface) };
	}
	return mapFoliageLevels(result, (level) => materialTable.has(level.material) ? { ...level, material: materialTable.get(level.material) } : level);
}

//==============================================================================
// 빛 없이 보기의 물체. (재질을 적지 않은 모델은 저의 바탕 그림으로, 프리팹은 빛 없는 재질로 바꿔 지은 파일로)
//==============================================================================
function createUnlitObject(object) {
	if (object.prefab !== undefined) {
		return { ...object, prefab: composeUnlitPath(object.prefab) };
	}
	if (object.foliage !== undefined) {
		return mapFoliageLevels(object, (level) => level.material === undefined ? { ...level, material: FOLLOWED_UNLIT_NAME } : level);
	}
	const { isMtoonFollowed, ...rest } = object; // 툰 재질과 바깥선 껍데기는 빛 없이 보기에 들지 않는다.
	const plain = isMtoonFollowed !== undefined ? rest : object;
	return plain.model !== undefined && plain.material === undefined ? { ...plain, material: FOLLOWED_UNLIT_NAME } : plain;
}

function composeUnlitPath(path) {
	return path.slice(0, path.length - readFileName(path).length) + UNLIT_FILE_MARK + readFileName(path);
}

function createUnlitPrefab(bytes) {
	const data = readSceneText(new System.TextDecoder().decode(bytes));
	const unlitData = { ...data, objects: readList(data, "objects").map(createUnlitObject), materials: [...readList(data, "materials").map(createUnlitMaterial), FOLLOWED_UNLIT_MATERIAL] };
	return new System.TextEncoder().encode(writeSceneText(unlitData));
}

//==============================================================================
// 재질의 바탕색과 바탕 그림만 남긴 빛 없는 재질.
//==============================================================================
function createUnlitMaterial(material) {
	const result = { name: material.name, type: "unlit" };
	const tintColor = material.type === "toon" ? material.tintColor : undefined;
	const values = {
		isMaterialFollowed: material.isMaterialFollowed, baseColorTexture: material.baseColorTexture, cullMode: material.cullMode, alphaCutoff: material.alphaCutoff, blendMode: material.blendMode,
		baseColorFactor: tintColor !== undefined ? tintColor.slice(0, 3) : material.baseColorFactor,
		opacity: tintColor !== undefined ? tintColor[3] : material.opacity,
	};
	for (const name of System.Object.keys(values)) {
		if (values[name] !== undefined) {
			result[name] = values[name];
		}
	}
	return result;
}

//==============================================================================
// 격자의 값에서 네모만 잘라 내기. (TerrainData 의 readHeights, readWeights 와 같은 차례)
//==============================================================================
function cutRegion(values, region, resolution, channelCount, sliceCount) {
	const rowLength = region.columnCount * channelCount;
	const result = new values.constructor(rowLength * region.rowCount * sliceCount);
	for (let slice = 0; slice < sliceCount; ++slice) {
		for (let row = 0; row < region.rowCount; ++row) {
			const offset = ((slice * resolution + region.row + row) * resolution + region.column) * channelCount;
			result.set(values.subarray(offset, offset + rowLength), (slice * region.rowCount + row) * rowLength);
		}
	}
	return result;
}

//==============================================================================
// 뿌리기를 고치는 걸음 하나를 하거나 되돌리기. (SceneDocument.changeFoliage 의 걸음)
//==============================================================================
function applyFoliageStep(data, step) {
	switch (step.kind) {
		case "insert": {
			return data.insertType(step.typeIndex, step.settings);
		}
		case "remove": {
			step.change = data.removeType(step.typeIndex);
			return step.change !== null;
		}
		case "set": {
			return data.setType(step.typeIndex, step.after);
		}
		default: {
			return data.applyChange(step.change);
		}
	}
}

function revertFoliageStep(data, step) {
	switch (step.kind) {
		case "insert": {
			data.removeType(step.typeIndex);
			return;
		}
		case "remove": {
			data.insertType(step.typeIndex, step.settings);
			data.revertChange(step.change);
			return;
		}
		case "set": {
			data.setType(step.typeIndex, step.before);
			return;
		}
		default: {
			data.revertChange(step.change);
		}
	}
}

//==============================================================================
// 되돌리기 한 칸이 쥔 지형과 심은 것의 값의 크기. (심은 것 하나는 수 열둘과 번호)
//==============================================================================
function readEditByteLength(entry) {
	const terrainLength = entry.terrainEdit !== null ? entry.terrainEdit.values.byteLength : 0;
	return entry.foliageEditList.flatMap((edit) => edit.stepList).reduce((total, step) => total + (step.change !== undefined && step.change !== null ? readChangeSize(step.change) * 112 : 0), terrainLength);
}

function readChangeSize(change) {
	return change.removed.ids.length + change.added.ids.length;
}

//==============================================================================
// 지형 자료의 레이어 수와 무게 전체.
//==============================================================================
function readLayerValues(data) {
	const weights = data.getWeights().slice();
	return { layerCount: data.getLayerCount(), weights: weights, byteLength: weights.byteLength };
}

//==============================================================================
// 되돌리기에 둔 지형 자료 하나. (객체를 그대로 쥔다)
//==============================================================================
function readDataValues(data) {
	return { data: data, byteLength: data.getHeights().byteLength + data.getWeights().byteLength };
}

//==============================================================================
// 붓질 앞의 값을 통째로 뜬 것.
//==============================================================================
function readTerrainValues(data, kind) {
	return kind === "holes" ? data.readHoles(readWholeHoleRegion(data)) : (kind === "heights" ? data.getHeights() : data.getWeights()).slice();
}

function readWholeHoleRegion(data) {
	const cellCount = data.getResolution() - 1;
	return { column: 0, row: 0, columnCount: cellCount, rowCount: cellCount };
}

function isSameBytes(bytes, other) {
	if (bytes === other) {
		return true;
	}
	if (bytes.length !== other.length) {
		return false;
	}
	for (let index = 0; index < bytes.length; ++index) {
		if (bytes[index] !== other[index]) {
			return false;
		}
	}
	return true;
}
