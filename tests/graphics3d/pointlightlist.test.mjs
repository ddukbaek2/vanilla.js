//==============================================================================
// 물체마다 점광 고르기의 시험. (node tests/graphics3d/pointlightlist.test.mjs, 크롬이 없어도 된다)
// - 1. 고른 것이 닿는 빛 가운데 점수가 큰 것과 같다. (모든 빛을 줄 세워 앞의 것을 뽑은 것과 견준다, 구 400 개 x 한도 셋)
// - 2. 닿지 않는 빛, 끈 빛, 값이 수가 아닌 빛, 직접까지 구운 빛은 고르지 않는다. 경계를 믿지 못하면 닿지 않아 보이는 빛도 남는 자리에 넣는다.
// - 3. 번호 목록의 짝 묶기: 512 개의 번호가 32 비트 float 로 그대로 돌아온다.
// - 4. 옛 유니폼 여덟 칸에 놓기: 그림자를 받는 빛은 제 번호의 자리, 나머지는 그 밖의 자리다.
// - 5. 한도: 장면 512 개, 물체마다 8 개, setPointLightLimit 과 품질 항목은 물체마다의 수를 정한다.
// - 6. 묶은 번호를 푸는 셰이더 글의 int 는 모두 highp 다. (조각 셰이더의 int 는 처음에 mediump 라 16 비트로 셈하는 GPU 가 번호를 잃는다)
// - 7. 인스턴스 꼴의 번호 자리: 행렬 조각을 단 꼴(뿌리기)만, 사용자 어트리뷰트의 마지막 자리가 비었을 때 그 자리다. (번호 16 개 안)
//==============================================================================
import { LightEnvironment, LIGHT_ENVIRONMENT_MAXIMUM_POINT_LIGHTS, LIGHT_ENVIRONMENT_MAXIMUM_SCENE_POINT_LIGHTS } from "../../import.js";
import { InstanceLayout3D } from "../../src/graphics3d/renderer3d.js";
import { PointLightList } from "../../src/graphics3d/pointlightlist.js";
import fs from "node:fs";
import { check, checkEqual, finish } from "../testcheck.mjs";

let seed = 11;
const random = () => {
	seed = (seed * 16807) % 2147483647;
	return seed / 2147483647;
};
const list = new PointLightList(null);
const readSelected = (count) => Array.from(PointLightList.readSelectedIndices()).slice(0, count);

// 1. 모든 빛을 줄 세운 것과 견주기.
const lights = Array.from({ length: 300 }, () => ({ position: [random() * 40, random() * 4, random() * 40], color: [random(), random(), random()], intensity: 0.5 + random() * 3, range: 3 + random() * 6 }));
const lightEnvironment = new LightEnvironment();
lightEnvironment.setPointLights(lights);
const record = list.readRecord(lightEnvironment, [0, 0, 0], null);
checkEqual(list.readRecord(lightEnvironment, [0, 0, 0], null).serial, record.serial, "바뀌지 않으면 다시 쓰지 않음");
const readScore = (light, sphere) => {
	const distance = Math.hypot(...light.position.map((value, axis) => value - sphere[axis]));
	if (distance >= light.range + sphere[3]) {
		return -1;
	}
	const window = Math.max(0, 1 - (Math.max(0, distance - sphere[3]) / light.range) ** 4) ** 2;
	return (light.color[0] * 0.2126 + light.color[1] * 0.7152 + light.color[2] * 0.0722) * light.intensity * window / Math.max(distance * distance + sphere[3] * sphere[3], 0.01);
};
let fullCount = 0;
let differentCount = 0;
for (let index = 0; index < 400; ++index) {
	const sphere = [random() * 40, random() * 2, random() * 40, 0.2 + random() * 2];
	for (const limit of [1, 3, 8]) {
		const expected = lights.map((light, lightIndex) => ({ lightIndex: lightIndex, score: readScore(light, sphere) })).filter((entry) => entry.score >= 0).sort((first, second) => second.score - first.score).slice(0, limit).map((entry) => entry.lightIndex).sort((first, second) => first - second);
		const selected = readSelected(PointLightList.selectPointLights(record, ...sphere, limit, true, false));
		differentCount += selected.join() !== expected.join() ? 1 : 0;
		fullCount += expected.length === limit ? 1 : 0;
	}
}
checkEqual(differentCount, 0, "줄 세워 뽑은 것과 같음");
check(fullCount > 600, "한도까지 찬 구가 넉넉함 (" + fullCount + ")");

// 2. 고르지 않는 빛.
const oddEnvironment = new LightEnvironment();
oddEnvironment.setPointLights([
	{ position: [0, 0, 0], intensity: 1, range: 2 },
	{ position: [20, 0, 0], intensity: 50, range: 2 },
	{ position: [0, 0, 0], intensity: 0, range: 2 },
	{ position: [NaN, 0, 0], intensity: 1, range: 2 },
	{ position: [0, 1, 0], intensity: 1, range: 2, bakeMode: "baked" },
	{ position: [0, 1, 0], intensity: 1, range: 4, direction: [0, 1, 0], outerConeAngle: 0.4 },
	{ position: [0, 1, 0], intensity: 1, range: 4, direction: [0, -1, 0], outerConeAngle: 0.4 },
	{ position: [0, 9, 0], intensity: 1 },
]);
const oddRecord = list.readRecord(oddEnvironment, [0, 0, 0], null);
const selectOdd = (isBoundsTrusted, isBakedSkipped) => readSelected(PointLightList.selectPointLights(oddRecord, 0, 0, 0, 0.3, 8, isBoundsTrusted, isBakedSkipped));
check(![1, 2, 3, 5].some((index) => selectOdd(true, false).includes(index)) && [0, 4, 6, 7].every((index) => selectOdd(true, false).includes(index)), "닿는 빛만 고름 (" + selectOdd(true, false).join() + ")");
check(!selectOdd(true, true).includes(4), "구운 빛을 뺌");
check([1, 5].every((index) => selectOdd(false, false).includes(index)), "경계를 믿지 못하면 남는 자리에 넣음 (" + selectOdd(false, false).join() + ")");
checkEqual(readSelected(PointLightList.selectPointLights(oddRecord, 0, 0, 0, 0.3, 1, false, true)).join(), "0", "한 자리면 닿는 센 빛");
checkEqual(PointLightList.selectPointLights(oddRecord, 0, 0, 0, 0.3, 0, true, false), 0, "한도 0");

// 3. 번호 목록.
const wideEnvironment = new LightEnvironment();
wideEnvironment.setPointLights(Array.from({ length: 600 }, (unused, index) => ({ position: [index * 10, 0, 0], range: 4 })));
const wideRecord = list.readRecord(wideEnvironment, [0, 0, 0], null);
checkEqual(wideRecord.lightCount, LIGHT_ENVIRONMENT_MAXIMUM_SCENE_POINT_LIGHTS, "장면의 한도");
const listValues = new Float32Array(4);
let wrongCount = 0;
for (let index = 0; index < LIGHT_ENVIRONMENT_MAXIMUM_SCENE_POINT_LIGHTS; ++index) {
	const count = PointLightList.selectPointLights(wideRecord, index * 10 + 5, 0, 0, 3, 8, true, false);
	PointLightList.writeSelectedList(listValues, 0, count);
	const indices = Array.from(listValues).flatMap((value) => [value & 4095, value >> 12]).filter((value) => value !== 4095);
	wrongCount += indices.join() !== readSelected(count).join() || !indices.includes(index) ? 1 : 0;
}
checkEqual(wrongCount, 0, "번호가 그대로 돌아옴");

// 4. 옛 유니폼 여덟 칸.
const placedIndices = new Int32Array(8);
const placedCount = PointLightList.selectPointLights(record, 20, 1, 20, 6, 8, true, false);
const placedSelected = readSelected(placedCount);
PointLightList.writePlacedIndices(placedIndices, placedCount, []);
checkEqual(Array.from(placedIndices).filter((index) => index >= 0).join(), placedSelected.join(), "그림자가 없으면 차례로");
const shadowedEnvironment = new LightEnvironment();
shadowedEnvironment.setPointLights(Array.from({ length: 12 }, (unused, index) => ({ position: [index % 2 === 0 ? 0 : 50, 0, 0], range: 4 })));
const shadowedRecord = list.readRecord(shadowedEnvironment, [0, 0, 0], [{ lightIndex: 2 }, { lightIndex: 3 }]);
PointLightList.writePlacedIndices(placedIndices, PointLightList.selectPointLights(shadowedRecord, 0, 0, 0, 1, 8, true, false), shadowedRecord.shadowSlots);
checkEqual(Array.from(placedIndices).join(), "0,4,2,-1,6,8,10,-1", "그림자를 받는 빛은 제 자리, 닿지 않는 그림자 빛의 자리는 빔");

// 5. 한도.
checkEqual(lightEnvironment.getPointLightCount(), LIGHT_ENVIRONMENT_MAXIMUM_POINT_LIGHTS, "물체마다의 한도");
check(lightEnvironment.isPointLightListed(), "여덟보다 많으면 고름");
lightEnvironment.setPointLightLimit(3);
checkEqual(lightEnvironment.getPointLightCount(), 3, "낮춘 한도");
checkEqual(lightEnvironment.getPointLights().length, 300, "장면의 빛은 그대로");
lightEnvironment.setPointLightLimit(0);
check(!lightEnvironment.isPointLightListed(), "한도 0 이면 점광이 없음");
lightEnvironment.setPointLightLimit(8);
lightEnvironment.setPointLights(lights.slice(0, 8));
check(!lightEnvironment.isPointLightListed(), "여덟 이하면 고르지 않음");

// 6. 빛 묶음이 기억할 자리보다 많을 때. (MToon 모형은 재질마다 빛 묶음이 있다)
const bufferCounts = { created: 0, live: 0 };
const countingContext = { UNIFORM_BUFFER: 1, DYNAMIC_DRAW: 2, createBuffer: () => { bufferCounts.created += 1; bufferCounts.live += 1; return {}; }, deleteBuffer: () => { bufferCounts.live -= 1; }, bindBuffer: () => {}, bufferData: () => {}, bindBufferBase: () => {} };
const crowdedList = new PointLightList(countingContext);
const createSmallEnvironment = () => {
	const environment = new LightEnvironment();
	environment.setPointLights(lights.slice(0, 12));
	return environment;
};
const bindAll = (environments) => environments.forEach((environment) => crowdedList.bind(crowdedList.readRecord(environment, [0, 0, 0], null)));
for (const count of [24, 70]) {
	const environments = Array.from({ length: count }, createSmallEnvironment);
	for (let frame = 0; frame < 5; ++frame) {
		bindAll(environments);
	}
	const createdCount = bufferCounts.created;
	bindAll(environments);
	bindAll(environments);
	checkEqual(bufferCounts.created, createdCount, `빛 묶음 ${count} 개를 돌아가며 써도 버퍼를 다시 짓지 않음`);
}
crowdedList.destroy();
checkEqual(bufferCounts.live, 0, "지우면 버퍼가 남지 않음");
const passingList = new PointLightList(countingContext);
for (let index = 0; index < 100; ++index) {
	const environment = createSmallEnvironment();
	passingList.bind(passingList.readRecord(environment, [0, 0, 0], null));
}
checkEqual(bufferCounts.live, 16, "한 번 쓰고 마는 빛 묶음은 쌓이지 않음");

// 7. 묶은 번호를 푸는 셰이더 글.
const source = fs.readFileSync(new URL("../../src/graphics3d/pointlightlist.js", import.meta.url), "utf8");
for (const text of ["highp int readPointLightIndex(int slot)", "highp int indexPair = ", "highp int index = (slot & 1)", "void selectPointLight(highp int index)", "highp int index = readPointLightIndex(slot);"]) {
	check(source.includes(text), `번호를 32 비트로 풂: ${text}`);
}

// 7. 인스턴스 꼴의 번호 자리.
const twoAttributes = [{ name: "instancePlacement", size: 4 }, { name: "instanceTurn", size: 4 }, { name: "instanceTint", size: 4 }];
const matrixChunk = "mat4 readInstanceMatrix(mat4 objectMatrix, vec3 localPosition) { return objectMatrix; }";
checkEqual(new InstanceLayout3D(twoAttributes, matrixChunk).getPointLightLocation(), 15, "행렬 조각을 단 꼴");
checkEqual(new InstanceLayout3D(twoAttributes).getPointLightLocation(), -1, "행렬이 없는 꼴은 버퍼 전체가 같은 번호");
checkEqual(new InstanceLayout3D([...twoAttributes, { name: "instanceExtra", size: 1 }], matrixChunk).getPointLightLocation(), -1, "마지막 자리를 쓰는 꼴");
checkEqual(new InstanceLayout3D([...twoAttributes, { name: "instanceLineId", size: 1 }], matrixChunk).getPointLightLocation(), -1, "선 번호를 쓰는 꼴");
const matrixAttribute = { name: "instanceMatrix", size: 16 };
const lineAttributes = [matrixAttribute, { name: "instanceLineId", size: 1 }, { name: "instanceExtra", size: 1 }];
checkEqual(new InstanceLayout3D([matrixAttribute]).getPointLightLocation(), 15, "행렬을 담은 꼴");
checkEqual(new InstanceLayout3D(lineAttributes).getPointLightLocation(), 14, "선 번호와 사용자 어트리뷰트 하나");
checkEqual(new InstanceLayout3D([...lineAttributes, { name: "instanceOther", size: 1 }]).getPointLightLocation(), -1, "빈 자리가 없는 꼴");
finish("pointlightlist");
