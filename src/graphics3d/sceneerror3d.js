//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;


//==============================================================================
// 3D 씬의 오류. (Scene3D 와 씬의 충돌과 길 찾기가 던진다, 러스트 판 src/graphics3d/sceneerror3d.rs 와 같은 코드)
// - 글(text, message)은 콘솔에 적는 한국어다. 다른 언어로 보이거나 까닭마다 달리 다루려면 code 로 가르고 nameList 와 pathList 로 글을 짓는다. (SceneObject3D.getModelWarningList 의 칸과 같다)
// - 칸의 값이 틀린 것. (pathList 는 그 칸의 자리 하나, objects[2].mesh.width 꼴)
//   numberExpected (수), booleanExpected, textExpected, fileExpected (파일의 경로), amountExpected (0 ~ 1 의 수나 true, false), drawableExpected (드로어블의 이름이나 번호), arrayExpected, objectExpected, numberArrayExpected, weightsExpected (이름마다 수), namesExpected (이름마다 글),
//   textureExpected, vectorExpected (nameList 는 수의 개수), choiceExpected (고를 값들), positiveNumberExpected, minimumNumberExpected (가장 작은 값), numberRangeExpected (가장 작은 값과 큰 값), integerRangeExpected (같다), positiveVectorExpected (개수),
//   itemCountExpected (가장 많은 수), colorExpected ("#rrggbb"), foliageColliderExpected (심은 것의 충돌에 크기가 없음), foliageLevelExpected (단계에 모형이나 도형 하나가 없음).
// - 칸들이 서로 맞지 않는 것. (pathList 는 그 물체나 칸)
//   meshWithModel, excludedWithPrefab, excludedWithTerrain, excludedWithFoliage (nameList 는 함께 적지 못하는 칸), streamingWithoutPrefab, colliderOnPrefab, colliderOnFoliage, colliderOnTerrain, heightFieldWithoutTerrain, colliderSizeMissing, terrainRotated, terrainScaled, foliageRotated, foliageScaled,
//   areaRepeated (구역의 번호), fogIncomplete (빠진 칸), nameMissing, nameRepeated (이름), parentMissing (부모의 이름), parentCycle (물체의 이름), cameraMissing (이름), objectMissing (이름), materialMissing (재질의 이름), materialInUse (물체와 재질), lightmapNameRepeated (구울 때의 이름과 물체의 이름), sceneNotReady (아직 읽는 중).
// - 파일. fileNotJson (까닭), fileNotScene, versionInvalid, versionTooNew (읽는 판과 파일의 판), fileUnreadable, textureUnreadable, modelUnreadable, modelToonUnreadable, terrainUnreadable, foliageUnreadable, prefabUnreadable, navigationUnreadable (모두 pathList 가 그 파일, cause 가 안쪽의 까닭),
//   oldFbx (7.0 보다 옛 FBX), unknownFormat (둘 다 modelUnreadable 의 cause), prefabCycle (pathList 가 도는 차례), prefabReadOnly (물체나 재질의 이름과 원본 파일), navigationFileMissing.
// - 충돌. (nameList 는 물체의 이름) colliderFlat (배율에 눌림), convexHullFailed, triangleMeshFailed, colliderUnmeasured (모형에 메시가 없음).
//==============================================================================
/**
 * @example <caption>오류를 화면의 언어로 보이기</caption>
 * import { Scene3D, SceneError3D } from "./vanilla.js";
 * const context = document.createElement("canvas").getContext("webgl2");
 * const text = JSON.stringify({ kind: "scene3d", version: 1, objects: [{ name: "ramp", mesh: { type: "wedge", width: -1 } }] });
 * try {
 * 	await Scene3D.createFromFiles(context, text, async () => new Uint8Array(0));
 * }
 * catch (error) {
 * 	const isSize = error instanceof SceneError3D && error.code === "positiveNumberExpected";
 * 	console.log(isSize ? `${error.pathList[0]} must be greater than 0` : error.message);
 * }
 */
export class SceneError3D extends System.Error {
	/** @type { string } */ code; // 무엇이 틀렸는지의 코드.
	/** @type { Array<string> } */ nameList; // 이름과 값들. (코드마다 뜻이 다르다, 위의 목록)
	/** @type { Array<string> } */ pathList; // 씬 파일의 칸이나 파일의 자리들.
	/** @type { string } */ text; // 콘솔에 적는 글. (message 와 같다)

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @param { string } code - 코드.
	 * @param { string } text - 콘솔에 적는 글.
	 * @param { { nameList?: Array<string | number>, pathList?: Array<string>, cause?: any } } [options] - 이름들, 자리들, 안쪽의 까닭. (cause 는 자바스크립트 Error 의 칸 그대로)
	 */
	constructor(code, text, { nameList = [], pathList = [], cause = undefined } = {}) {
		super(text, cause !== undefined ? { cause: cause } : undefined);
		this.name = "SceneError3D";
		this.code = code;
		this.nameList = nameList.map(System.String);
		this.pathList = pathList.map((path) => path.replace(/^물체 "/, "objects \"")); // 글에는 물체의 이름으로 적은 자리.
		this.text = text;
	}
}
