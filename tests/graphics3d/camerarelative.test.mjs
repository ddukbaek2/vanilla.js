//==============================================================================
// Camera3D 카메라 상대 행렬과 앞뒤 거리 맞추기 시험. (node tests/graphics3d/camerarelative.test.mjs)
// - 러스트 판 짝: src/graphics3d/camera3d.rs 의 시험. (옮길 때 같은 값을 본다)
// - 눈이 원점에서 10^6, 10^7 떨어져도 상대 보기 행렬이 원점 둘레의 것과 같은지, 원 행렬 카메라의 상대 보기, fitClipDistances 의 앞뒤 거리를 본다.
//==============================================================================
import { Camera3D } from "../../src/graphics3d/camera3d.js";
import { Vector3 } from "../../src/base/vector3.js";
import { Matrix4 } from "../../src/base/matrix4.js";
import { check, checkEqual, checkNear, finish } from "../testcheck.mjs";

const System = globalThis;

// 큰 자리로 옮긴 카메라의 상대 행렬. (2 진 소수라 64 비트 빼기에서 값이 그대로)
function readRelativeElements(baseDistance) {
	const camera = new Camera3D();
	camera.setPerspective(0.9, 0.1, 60);
	camera.setAspectRatio(4 / 3);
	camera.lookAt(Vector3.create(baseDistance + 0.5, 3, baseDistance + 6), Vector3.create(baseDistance, 0.5, baseDistance));
	return { view: System.Array.from(camera.getRelativeViewMatrix().getElements()), viewProjection: System.Array.from(camera.getRelativeViewProjectionMatrix().getElements()), camera: camera };
}

// 1. 원점, 10^6, 10^7 에서 상대 행렬이 같다.
const origin = readRelativeElements(0);
for (const baseDistance of [1000000, 10000000]) {
	const far = readRelativeElements(baseDistance);
	checkEqual(far.view.join(","), origin.view.join(","), "상대 보기 행렬이 원점 둘레와 같음 " + baseDistance);
	checkEqual(far.viewProjection.join(","), origin.viewProjection.join(","), "상대 보기 투영 행렬이 원점 둘레와 같음 " + baseDistance);
}
// 상대 보기는 이동 칸이 0 이고 돌림은 원래 보기와 같다. (원점 둘레)
checkEqual(origin.view[12], 0, "상대 보기 이동 x 0");
checkEqual(origin.view[13], 0, "상대 보기 이동 y 0");
checkEqual(origin.view[14], 0, "상대 보기 이동 z 0");
const originViewElements = origin.camera.getViewMatrix().getElements();
for (const index of [0, 1, 2, 4, 5, 6, 8, 9, 10]) {
	checkEqual(origin.view[index], originViewElements[index], "상대 보기 돌림 칸 " + index);
}
// 32 비트 보기 행렬은 10^7 에서 이동 칸의 걸음이 1 이다. (상대 행렬이 없으면 떨린다)
checkEqual(System.Math.fround(10000000 + 0.3) - 10000000, 0, "10^7 에서 32 비트 걸음 1");
checkEqual(System.Math.fround(1000000 + 0.3) - 1000000, 0.3125, "10^6 에서 32 비트 걸음 0.0625");

// 2. 카메라를 옮기면 상대 행렬도 다시 셈한다.
const movingCamera = new Camera3D();
movingCamera.setPerspective(0.9, 0.1, 60);
movingCamera.lookAt(Vector3.create(0, 0, 5), Vector3.create(0, 0, 0));
const firstViewProjection = System.Array.from(movingCamera.getRelativeViewProjectionMatrix().getElements());
movingCamera.lookAt(Vector3.create(5, 0, 0), Vector3.create(0, 0, 0));
const secondViewProjection = System.Array.from(movingCamera.getRelativeViewProjectionMatrix().getElements());
check(firstViewProjection.join(",") !== secondViewProjection.join(","), "lookAt 뒤 상대 행렬을 다시 셈");

// 3. 원 행렬 카메라는 받은 보기의 이동 칸을 0 으로 둔 것이 상대 보기다.
const rawCamera = new Camera3D();
const rawView = Matrix4.createLookAt(Vector3.create(3, 4, 5), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));
rawCamera.setMatrices(rawView, Matrix4.createPerspective(0.8, 1, 0.1, 50));
const rawRelative = rawCamera.getRelativeViewMatrix().getElements();
const rawElements = rawView.getElements();
for (let index = 0; index < 12; ++index) {
	checkEqual(rawRelative[index], rawElements[index], "원 행렬 상대 보기 칸 " + index);
}
checkEqual(rawRelative[12] + rawRelative[13] + rawRelative[14], 0, "원 행렬 상대 보기 이동 0");
checkEqual(rawRelative[15], 1, "원 행렬 상대 보기 w 1");

// 4. fitClipDistances: 경계 구의 앞뒤를 덮고 깊이 비를 넘지 않는다.
const fitCamera = new Camera3D();
fitCamera.setPerspective(0.8, 0.1, 100);
fitCamera.lookAt(Vector3.create(0, 0, 7000000), Vector3.create(0, 0, 0));
fitCamera.fitClipDistances(Vector3.create(0, 0, 0), 6400000);
checkNear(fitCamera.getFarDistance(), 13400000, 1e-6, "행성 둘레 먼 거리");
checkNear(fitCamera.getNearDistance(), 600000, 1e-6, "행성 둘레 가까운 거리");
fitCamera.lookAt(Vector3.create(0, 6400001.5, 0), Vector3.create(1, 6400001.5, 0));
fitCamera.fitClipDistances(Vector3.create(2, 6400001, 0), 0.5);
checkNear(fitCamera.getFarDistance(), 2.5, 1e-6, "풀잎 둘레 먼 거리");
checkNear(fitCamera.getNearDistance(), 1.5, 1e-6, "풀잎 둘레 가까운 거리");
// 구 안에 눈이 있으면 가까운 거리는 먼 거리 / 깊이 비와 최소 가까운 거리 가운데 큰 것.
fitCamera.lookAt(Vector3.create(0, 0, 0), Vector3.create(0, 0, -1));
fitCamera.fitClipDistances(Vector3.create(0, 0, 0), 1000, 0.01, 10000);
checkNear(fitCamera.getFarDistance(), 1000, 1e-9, "구 안 먼 거리");
checkNear(fitCamera.getNearDistance(), 0.1, 1e-9, "구 안 가까운 거리");
// 구가 눈 뒤에 있으면 최소 거리로 줄인다.
fitCamera.fitClipDistances(Vector3.create(0, 0, 50), 1, 0.01, 10000);
checkNear(fitCamera.getFarDistance(), 0.02, 1e-12, "뒤의 구 먼 거리");
checkNear(fitCamera.getNearDistance(), 0.01, 1e-12, "뒤의 구 가까운 거리");
// setClipDistances 는 투영을 다시 짓는다.
fitCamera.setClipDistances(0.5, 20);
checkEqual(fitCamera.getNearDistance(), 0.5, "setClipDistances 가까운 거리");
checkEqual(fitCamera.getFarDistance(), 20, "setClipDistances 먼 거리");
const projectionElements = fitCamera.getProjectionMatrix().getElements();
checkNear(projectionElements[14], System.Math.fround(-(2 * 20 * 0.5) / (20 - 0.5)), 1e-6, "setClipDistances 투영 칸");

finish("camerarelative");
