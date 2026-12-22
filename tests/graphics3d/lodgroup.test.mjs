//==============================================================================
// LodGroup 시험. (node tests/graphics3d/lodgroup.test.mjs)
// - 러스트 판 짝: src/graphics3d/lodgroup.rs 의 시험. (같은 값을 본다)
// - 화면 높이 비율 셈(원근 시야각, 직교, 원 행렬, 배율), 단계 고르기, 여유, 노드 켜고 끄기, 강제 단계, 프레임마다 한 번, 교차 페이드, 모형 경계를 본다.
//==============================================================================
import { LodGroup, LodFadeMode } from "../../src/graphics3d/lodgroup.js";
import { Camera3D } from "../../src/graphics3d/camera3d.js";
import { Matrix4 } from "../../src/base/matrix4.js";
import { Vector3 } from "../../src/base/vector3.js";
import { WorldNode } from "../../src/core/node/worldnode.js";
import { check, checkEqual, checkNear, finish } from "../testcheck.mjs";

// 세로 시야각 90 도 카메라. (투영의 세로 배율 1, 반지름 1 이면 화면 높이 비율 = 1 / 거리)
function createCamera(distance) {
	const camera = new Camera3D();
	camera.setPerspective(Math.PI / 2, 0.1, 1000);
	camera.lookAt(Vector3.create(0, 0, distance), Vector3.create(0, 0, 0), Vector3.up());
	return camera;
}

// 문턱 0.5, 0.2, 0.05 의 세 단계.
function createGroup(nodesList) {
	const lodGroup = new LodGroup();
	const thresholdList = [0.5, 0.2, 0.05];
	lodGroup.setLevels(thresholdList.map((threshold, index) => ({ screenRelativeHeight: threshold, nodes: nodesList === undefined ? [] : nodesList[index] })));
	lodGroup.setSize(1);
	return lodGroup;
}

// 거리마다 고른 단계.
function readLevels(lodGroup, distanceList) {
	return distanceList.map((distance) => lodGroup.update(createCamera(distance)));
}

// 기본 값과 잘못된 값.
{
	const lodGroup = new LodGroup();
	checkEqual(lodGroup.getSize(), 0.5, "기준 크기 기본 0.5");
	checkEqual(lodGroup.getTransitionMargin(), 0.05, "여유 기본 0.05");
	checkEqual(lodGroup.getCurrentLevel(), -1, "고르기 앞은 -1");
	checkEqual(lodGroup.getForcedLevel(), -1, "강제 단계 없음");
	checkEqual(lodGroup.getLevelCount(), 0, "단계 없음");
	lodGroup.setSize(-1);
	lodGroup.setSize(Number.NaN);
	lodGroup.setSize(Infinity);
	checkEqual(lodGroup.getSize(), 0.5, "음수, NaN, 무한 크기는 무시");
	lodGroup.setTransitionMargin(1);
	lodGroup.setTransitionMargin(-0.1);
	checkEqual(lodGroup.getTransitionMargin(), 0.05, "0 미만, 1 이상 여유는 무시");
	checkEqual(lodGroup.update(createCamera(5)), 0, "단계가 없으면 끔 (단계 수 0)");
	check(lodGroup.isCulled(), "단계가 없으면 꺼짐");
	const group = createGroup();
	checkEqual(group.getLevelCount(), 3, "단계 수");
	checkEqual(group.getLevel(1).screenRelativeHeight, 0.2, "단계 문턱 읽기");
	checkEqual(group.getLevel(3), null, "범위 밖 단계는 null");
	checkEqual(group.getLevel(-1), null, "음수 단계는 null");
}

// 화면 높이 비율: 원근 시야각, 직교, 원 행렬, 배율.
{
	const origin = Vector3.create(0, 0, 0);
	checkEqual(LodGroup.calculateScreenRelativeHeight(createCamera(10), origin, 1), 0.1, "시야각 90 도, 반지름 1, 거리 10 은 0.1");
	const narrowCamera = new Camera3D();
	narrowCamera.setPerspective(Math.PI / 3, 0.1, 1000);
	narrowCamera.lookAt(Vector3.create(0, 0, 10), origin, Vector3.up());
	checkNear(LodGroup.calculateScreenRelativeHeight(narrowCamera, origin, 1), 1 / Math.tan(Math.PI / 6) / 10, 1e-6, "시야각 60 도는 1 / tan(30 도) / 거리");
	checkNear(LodGroup.calculateScreenRelativeHeight(narrowCamera, Vector3.create(0, 0, 5), 2), 2 / Math.tan(Math.PI / 6) / 5, 1e-6, "기준 점이 가까우면 크다");
	checkEqual(LodGroup.calculateScreenRelativeHeight(createCamera(0), origin, 1), Infinity, "거리 0 은 무한");
	const orthographicCamera = new Camera3D();
	orthographicCamera.setOrthographic(20, 0.1, 5000);
	orthographicCamera.lookAt(Vector3.create(0, 0, 10), origin, Vector3.up());
	const nearOrthographic = LodGroup.calculateScreenRelativeHeight(orthographicCamera, origin, 2);
	orthographicCamera.lookAt(Vector3.create(0, 0, 1000), origin, Vector3.up());
	const farOrthographic = LodGroup.calculateScreenRelativeHeight(orthographicCamera, origin, 2);
	checkNear(nearOrthographic, 0.2, 1e-6, "직교 보이는 높이 20, 반지름 2 는 0.2");
	checkEqual(farOrthographic, nearOrthographic, "직교는 거리와 상관없음");
	const rawCamera = new Camera3D();
	rawCamera.setMatrices(Matrix4.createLookAt(Vector3.create(3, 4, 0), origin, Vector3.up()), Matrix4.createPerspective(Math.PI / 2, 1, 0.1, 100));
	checkNear(LodGroup.calculateScreenRelativeHeight(rawCamera, origin, 1), 0.2, 1e-6, "원 행렬 원근은 행렬에서 읽음 (거리 5)");
	const rawOrthographicCamera = new Camera3D();
	rawOrthographicCamera.setMatrices(Matrix4.createLookAt(Vector3.create(0, 0, 10), origin, Vector3.up()), Matrix4.createOrthographic(-8, 8, -4.5, 4.5, 0.1, 100));
	checkNear(LodGroup.calculateScreenRelativeHeight(rawOrthographicCamera, origin, 1), 2 / 9, 1e-6, "원 행렬 직교는 2 / 보이는 높이");
	checkEqual(LodGroup.calculateScreenRelativeHeight(createCamera(10), origin, 1, 2), 0.2, "배율 2 는 두 배");
}

// 단계 고르기: 가까우면 고운 단계, 멀면 거친 단계, 마지막 문턱 밑은 끔.
{
	const lodGroup = createGroup();
	checkEqual(readLevels(lodGroup, [1, 3, 10, 30, 1]).join(","), "0,1,2,3,0", "거리 1, 3, 10, 30, 1 의 단계");
	checkEqual(lodGroup.isCulled(), false, "다시 가까우면 켜짐");
	checkNear(lodGroup.getDistance(), 1, 1e-12, "잰 거리");
	checkEqual(lodGroup.getScreenRelativeHeight(), 1, "잰 화면 높이 비율");
	const jumpGroup = createGroup();
	checkEqual(readLevels(jumpGroup, [1, 30, 3]).join(","), "0,3,1", "여러 단계를 한 번에 건넘");
}

// 여유: 문턱을 여유만큼 넘어야 바뀐다. (기본 0.05, 0 이면 문턱에서 바로)
{
	const lodGroup = createGroup();
	checkEqual(readLevels(lodGroup, [1 / 0.25, 1 / 0.195, 1 / 0.189, 1 / 0.205, 1 / 0.211]).join(","), "1,1,2,2,1", "문턱 0.2 언저리에서 여유 0.05");
	const strictGroup = createGroup();
	strictGroup.setTransitionMargin(0);
	checkEqual(readLevels(strictGroup, [1 / 0.25, 1 / 0.199, 1 / 0.201]).join(","), "1,2,1", "여유 0 은 문턱에서 바로");
	const wideGroup = createGroup();
	wideGroup.setTransitionMargin(0.2);
	checkEqual(readLevels(wideGroup, [1 / 0.25, 1 / 0.17, 1 / 0.155, 1 / 0.23, 1 / 0.245]).join(","), "1,1,2,2,1", "여유 0.2");
}

// 노드 켜고 끄기: 처음 고를 때 다른 단계 노드를 끄고, 바뀔 때만 바꾸고, 여러 단계에 든 노드는 켠 채로, 끔이면 모두 끈다.
{
	const highNode = new WorldNode();
	const middleNode = new WorldNode();
	const lowNode = new WorldNode();
	const sharedNode = new WorldNode();
	const lodGroup = createGroup([[highNode, sharedNode], [middleNode, sharedNode], [lowNode]]);
	const readVisibility = () => [highNode, middleNode, lowNode, sharedNode].map((node) => (node.isVisible() ? 1 : 0)).join("");
	lodGroup.update(createCamera(1));
	checkEqual(readVisibility(), "1001", "처음 단계 0: 높음과 같이 쓰는 노드만");
	lodGroup.update(createCamera(3));
	checkEqual(readVisibility(), "0101", "단계 1: 중간과 같이 쓰는 노드");
	middleNode.setVisible(false);
	lodGroup.update(createCamera(3.1));
	checkEqual(readVisibility(), "0001", "단계가 그대로면 게임이 바꾼 보이기를 둔다");
	lodGroup.update(createCamera(10));
	checkEqual(readVisibility(), "0010", "단계 2: 낮음만");
	lodGroup.update(createCamera(30));
	checkEqual(readVisibility(), "0000", "끔: 모두 끔");
	lodGroup.update(createCamera(1));
	checkEqual(readVisibility(), "1001", "다시 단계 0");
	lodGroup.setLevels([{ screenRelativeHeight: 0.1, nodes: [lowNode] }]);
	checkEqual(lodGroup.getCurrentLevel(), -1, "단계를 바꾸면 다시 고름");
	lodGroup.update(createCamera(1));
	checkEqual(readVisibility(), "1011", "새 단계 목록의 노드만 맞추고 빠진 노드는 그대로");
}

// 강제 단계: 카메라와 상관없이, 단계 수 이상은 끔, 음수면 풀림.
{
	const highNode = new WorldNode();
	const lowNode = new WorldNode();
	const lodGroup = createGroup([[highNode], [], [lowNode]]);
	checkEqual(lodGroup.update(createCamera(30)), 3, "멀면 끔");
	lodGroup.forceLevel(0);
	checkEqual(lodGroup.getForcedLevel(), 0, "강제 단계 읽기");
	checkEqual(lodGroup.update(createCamera(30)), 0, "강제 0");
	checkEqual(highNode.isVisible(), true, "강제 0 은 높음 노드를 켬");
	lodGroup.forceLevel(99);
	checkEqual(lodGroup.update(createCamera(1)), 3, "단계 수 이상은 끔");
	check(lodGroup.isCulled() && !highNode.isVisible() && !lowNode.isVisible(), "강제 끔은 모두 끔");
	lodGroup.forceLevel(-1);
	checkEqual(lodGroup.getForcedLevel(), -1, "음수면 풀림");
	checkEqual(lodGroup.update(createCamera(10)), 2, "풀면 카메라로 고름");
	checkEqual(lowNode.isVisible(), true, "낮음 노드 켬");
}

// 엔진 프레임마다 한 번: 같은 프레임의 둘째 카메라는 고르지 않고, 엔진 배율을 곱한다.
{
	const fakeEngine = { frameNumber: 5, lodBias: 1, getFrameNumber() { return this.frameNumber; }, getLodBias() { return this.lodBias; } };
	globalThis.vanillaEngine = fakeEngine;
	try {
		const lodGroup = createGroup();
		checkEqual(lodGroup.update(createCamera(1)), 0, "프레임 5 의 주 카메라");
		checkEqual(lodGroup.update(createCamera(30)), 0, "같은 프레임의 둘째 카메라는 고르지 않음");
		checkNear(lodGroup.getDistance(), 1, 1e-12, "거리도 주 카메라 것");
		fakeEngine.frameNumber = 6;
		checkEqual(lodGroup.update(createCamera(30)), 3, "다음 프레임에 다시 고름");
		lodGroup.forceLevel(1);
		checkEqual(lodGroup.update(createCamera(30)), 1, "같은 프레임이라도 강제 단계는 바로");
		lodGroup.forceLevel(-1);
		fakeEngine.frameNumber = 7;
		fakeEngine.lodBias = 2;
		checkEqual(lodGroup.update(createCamera(3)), 0, "배율 2 면 거리 3 도 단계 0 (0.667)");
		checkNear(lodGroup.getScreenRelativeHeight(), 2 / 3, 1e-12, "배율을 곱한 화면 높이 비율");
		fakeEngine.frameNumber = 8;
		fakeEngine.lodBias = 0.5;
		checkEqual(lodGroup.update(createCamera(3)), 2, "배율 0.5 면 거리 3 은 단계 2 (0.167)");
	}
	finally {
		delete globalThis.vanillaEngine;
	}
}

// 교차 페이드: 시작, 가운데, 끝의 페이드 값, 두 단계의 값은 크기가 같고 부호가 엇갈림, 바꾸는 동안 두 단계 노드를 켬, 되돌아오기, 끔으로와 끔에서, none 으로 끝내기.
{
	const fakeEngine = { frameNumber: 0, time: 0, getFrameNumber() { return this.frameNumber; }, getLodBias() { return 1; }, getTimeManager() { return { getTime: () => this.time }; } };
	const nodeList = [new WorldNode(), new WorldNode(), new WorldNode()];
	const readFades = (lodGroup) => [0, 1, 2, 3].map((levelIndex) => lodGroup.getLevelFade(levelIndex)).join(",");
	const readNodes = () => nodeList.map((node) => (node.isVisible() ? 1 : 0)).join("");
	const step = (lodGroup, time, distance) => {
		fakeEngine.frameNumber += 1;
		fakeEngine.time = time;
		return lodGroup.update(createCamera(distance));
	};
	globalThis.vanillaEngine = fakeEngine;
	try {
		const lodGroup = createGroup([[nodeList[0]], [nodeList[1]], [nodeList[2]]]);
		checkEqual(lodGroup.getFadeMode(), LodFadeMode.none, "꼴 기본 none");
		checkEqual(lodGroup.getCrossFadeDuration(), 0.5, "교차 페이드 길이 기본 0.5 초");
		lodGroup.setFadeMode("other");
		lodGroup.setCrossFadeDuration(-1);
		checkEqual(lodGroup.getFadeMode() + "/" + lodGroup.getCrossFadeDuration(), "none/0.5", "모르는 꼴과 음수 길이는 무시");
		checkEqual(readFades(lodGroup), "0,0,0,0", "고르기 앞은 모두 0");
		lodGroup.setFadeMode(LodFadeMode.crossFade);
		checkEqual(step(lodGroup, 0, 1), 0, "처음 고르기");
		checkEqual(readFades(lodGroup), "1,0,0,0", "처음은 바꾸지 않음");
		checkEqual(step(lodGroup, 1, 3), 1, "단계 1 로");
		checkEqual(readFades(lodGroup), "1,-1,0,0", "시작: 나가는 단계 1, 들어오는 단계 -1");
		checkEqual(readNodes(), "110", "바꾸는 동안 두 단계 노드를 켬");
		step(lodGroup, 1.125, 3);
		checkEqual(readFades(lodGroup), "0.75,-0.75,0,0", "진행 0.25");
		step(lodGroup, 1.25, 3);
		checkEqual(lodGroup.getLevelFade(0), -lodGroup.getLevelFade(1), "가운데: 크기가 같고 부호가 엇갈림 (서로 엇갈린 디더)");
		checkEqual(lodGroup.getLevelFade(0) + (1 + lodGroup.getLevelFade(1)), 1, "보이는 몫의 합은 1");
		checkEqual(readNodes(), "110", "가운데도 두 단계 노드");
		step(lodGroup, 1.5, 3);
		checkEqual(readFades(lodGroup), "0,1,0,0", "끝: 지금 단계만 1");
		checkEqual(readNodes(), "010", "끝나면 나가는 단계 노드를 끔");
		// 되돌아오기.
		step(lodGroup, 2, 1);
		checkEqual(readFades(lodGroup), "-1,1,0,0", "단계 0 으로 시작");
		step(lodGroup, 2.1875, 1);
		checkEqual(readFades(lodGroup), "-0.625,0.625,0,0", "진행 0.375");
		checkEqual(lodGroup.update(createCamera(3)), 0, "같은 프레임에 다시 부르면 고르지 않음");
		checkEqual(readFades(lodGroup), "-0.625,0.625,0,0", "같은 프레임은 진행도 그대로");
		checkEqual(step(lodGroup, 2.1875, 3), 1, "다음 프레임에 단계 1 로 되돌아옴");
		checkEqual(readFades(lodGroup), "0.375,-0.375,0,0", "되돌아오면 두 단계를 맞바꾸고 보이는 몫이 이어짐 (단계 0 은 0.375 그대로)");
		checkEqual(readNodes(), "110", "되돌아오는 동안 두 단계 노드");
		step(lodGroup, 2.5, 3);
		checkEqual(readFades(lodGroup), "0,1,0,0", "되돌아온 바꾸기의 끝");
		// 끔으로, 끔에서.
		checkEqual(step(lodGroup, 3, 30), 3, "끔으로");
		checkEqual(lodGroup.isCulled(), true, "끔으로 바꾸는 동안도 isCulled");
		checkEqual(readFades(lodGroup), "0,1,0,0", "끔으로: 마지막 단계가 나간다");
		checkEqual(readNodes(), "010", "끔으로 바꾸는 동안 나가는 단계 노드는 켬");
		step(lodGroup, 3.25, 30);
		checkEqual(readFades(lodGroup), "0,0.5,0,0", "끔으로 진행 0.5");
		step(lodGroup, 3.5, 30);
		checkEqual(readFades(lodGroup) + "/" + readNodes(), "0,0,0,0/000", "끔으로 끝");
		checkEqual(step(lodGroup, 4, 10), 2, "끔에서 단계 2 로");
		checkEqual(readFades(lodGroup) + "/" + readNodes(), "0,0,-1,0/001", "끔에서: 들어오는 단계만");
		step(lodGroup, 4.25, 10);
		checkEqual(lodGroup.getLevelFade(2), -0.5, "끔에서 진행 0.5");
		lodGroup.setFadeMode(LodFadeMode.none);
		checkEqual(readFades(lodGroup), "0,0,1,0", "none 으로 바꾸면 바로 끝");
		// 길이 0 은 바로 바뀐다.
		lodGroup.setFadeMode(LodFadeMode.crossFade);
		lodGroup.setCrossFadeDuration(0);
		step(lodGroup, 5, 1);
		checkEqual(readFades(lodGroup) + "/" + readNodes(), "1,0,0,0/100", "길이 0 은 바로");
	}
	finally {
		delete globalThis.vanillaEngine;
	}
	// 엔진이 없으면 시간이 흐르지 않아 바로 바뀐다.
	const lodGroup = createGroup();
	lodGroup.setFadeMode(LodFadeMode.crossFade);
	readLevels(lodGroup, [1, 3]);
	checkEqual(readFades(lodGroup), "0,1,0,0", "엔진이 없으면 바로");
}

// 툰 모형의 경계: 경계 구를 모형 행렬로 옮기고 반지름에 가장 큰 축 길이를 곱한다.
{
	const lodGroup = new LodGroup();
	const mesh = { boundingCenter: [0, 1, 0], boundingRadius: 2 };
	const modelMatrix = Matrix4.createTranslation(10, 0, 0);
	modelMatrix.scale(3, 1, 2);
	lodGroup.setBoundsFromMesh(mesh, modelMatrix);
	const referencePoint = lodGroup.getReferencePoint();
	checkEqual([referencePoint.x, referencePoint.y, referencePoint.z].join(","), "10,1,0", "기준 점은 옮긴 경계 가운데");
	checkEqual(lodGroup.getSize(), 6, "기준 크기는 반지름 x 가장 큰 축 길이");
}

finish("LodGroup 시험");
