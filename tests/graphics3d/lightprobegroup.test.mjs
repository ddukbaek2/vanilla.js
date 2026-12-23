//==============================================================================
// 라이트 프로브 무리의 CPU 시험. (node tests/graphics3d/lightprobegroup.test.mjs)
// - 격자: 간격이 상자에 맞아떨어지게 줄고, 번호는 x 가 가장 빨리 돈다. 한 축이 납작하면 그 축은 프로브 하나다.
// - 섞기: 자리마다 곧은 식으로 변하는 빛을 담으면 격자 안 어디서나 그 식의 값이다. 격자 밖은 가장 가까운 끝, 막힌 프로브는 남은 것끼리 몫을 나눈다.
// - 자료: 쓰고 읽으면 계수가 비트까지 같고, 두 엔진이 같이 읽는 자료 파일(testdata/lightprobegroup.json)에서 같은 값이 나온다. 꼴이 다르면 던진다.
//   그 파일은 node tests/graphics3d/lightprobegroup.test.mjs --write 로 다시 쓴다.
// - 바탕빛 돌리기: 환경을 돌려 읽은 것과 벡터를 돌린 것이 같다.
// - 러스트 판 짝: src/graphics3d/lightprobegroup.rs 의 시험. (같은 값을 본다)
//==============================================================================
import fs from "node:fs";
import url from "node:url";
import { LightProbeGroup } from "../../src/graphics3d/lightprobegroup.js";
import { rotateIrradianceVectors, SphericalHarmonics } from "../../src/graphics3d/sphericalharmonics.js";
import { check, checkEqual, checkNear, finish } from "../testcheck.mjs";

const dataPath = url.fileURLToPath(new URL("./testdata/lightprobegroup.json", import.meta.url));

// 온 방향이 한 색인 빛.
function createConstant(color) {
	return SphericalHarmonics.createFromFunction(() => color);
}

// 1. 격자.
const group = new LightProbeGroup({ minimum: [0, 1, -2], maximum: [3, 1, 2], spacing: [1.4, 1, 2] });
checkEqual(group.getCounts().join(","), "4,1,3", "축마다의 프로브 수");
checkEqual(group.getSpacing().join(","), "1,1,2", "상자에 맞춘 간격");
checkEqual(group.getProbeCount(), 12, "프로브 수");
checkEqual(group.getProbePosition(6).join(","), "2,1,0", "프로브 6 의 자리");
checkEqual(new LightProbeGroup({ minimum: [0, 0, 0], maximum: [1, 0.3, 0.9], spacing: 0.1 }).getCounts().join(","), "11,4,10", "나누어떨어지는 간격");
check(group.readHarmonics([1, 1, 0]) === null, "값이 없으면 null");

// 2. 섞기.
const readLinear = ([x, , z]) => [1 + 0.25 * x, 2 - 0.1 * z, 0.5 + 0.1 * x + 0.05 * z];
for (let index = 0; index < group.getProbeCount(); index++) {
	group.setProbeHarmonics(index, createConstant(readLinear(group.getProbePosition(index))));
}
for (const position of [[0, 1, -2], [3, 1, 2], [1.3, 5, 0.7], [2.9, -3, -1.9]]) {
	const color = group.readHarmonics(position).readIrradiance([0.6, 0, 0.8]);
	readLinear(position).forEach((value, channel) => checkNear(color[channel], value, 0.002, "격자 안의 3 선형 " + position + " " + "rgb"[channel]));
}
const outside = group.readHarmonics([-7, 1, 9]).readIrradiance([0, 1, 0]);
readLinear([0, 1, 2]).forEach((value, channel) => checkNear(outside[channel], value, 0.002, "격자 밖은 가장 가까운 끝"));
group.setProbeHarmonics(0, null);
check(group.isProbeBlocked(0) && group.getProbeHarmonics(0) === null, "막힌 프로브");
const blocked = group.readHarmonics([0.25, 1, -2]).readIrradiance([0, 1, 0]);
readLinear([1, 1, -2]).forEach((value, channel) => checkNear(blocked[channel], value, 0.002, "막힌 프로브를 빼고 남은 것만"));
check(group.readHarmonics([0, 1, -2]) === null, "막힌 프로브의 자리는 섞을 것이 없다");

// 3. 자료.
const written = LightProbeGroup.createFromJsonText(group.toJsonText(), { intensity: 0.7 });
check(written.isReady() && written.getIntensity() === 0.7, "읽은 무리는 찍을 것이 없다");
for (let index = 1; index < group.getProbeCount(); index++) {
	const expected = group.getProbeHarmonics(index).getCoefficients();
	check(written.getProbeHarmonics(index).getCoefficients().every((value, order) => Object.is(value, expected[order])), "쓰고 읽은 계수가 비트까지 같다 " + index);
}
check(written.isProbeBlocked(0), "막힌 프로브도 그대로");
checkEqual(written.toJsonText(), group.toJsonText(), "다시 쓴 글이 같다");
const shared = new LightProbeGroup({ minimum: [-1, 0, 0], maximum: [1, 2, 0], spacing: 2 });
[(d) => [1 + d[0], 0.5 + 0.5 * d[1] * d[2], 0.25], (d) => [0.3, 0.4 + 0.2 * d[2], 1 + d[0] * d[1]], (d) => [2 + d[2] * d[2], 0.1, 0.7 - 0.3 * d[1]]].forEach((readColor, index) => shared.setProbeHarmonics(index, SphericalHarmonics.createFromFunction(readColor)));
shared.setProbeHarmonics(3, null);
if (process.argv.includes("--write")) {
	fs.writeFileSync(dataPath, shared.toJsonText() + "\n");
	console.log("자료를 다시 씀: " + dataPath);
}
const sharedText = fs.readFileSync(dataPath, "utf8");
// 자료 파일과 지금 셈한 계수는 0 가까운 셈 찌꺼기(1e-16 쯤)가 수학 함수의 구현마다 달라 글자로 견주지 않고 칸마다 견준다. (글자 같음은 위의 쓰고 다시 쓰기가 본다)
const sharedData = JSON.parse(sharedText);
const computedData = JSON.parse(shared.toJsonText());
checkEqual(JSON.stringify({ ...sharedData, coefficients: null }), JSON.stringify({ ...computedData, coefficients: null }), "두 엔진이 같이 읽는 자료의 격자와 막힘");
check(sharedData.coefficients.length === computedData.coefficients.length && sharedData.coefficients.every((value, order) => Math.abs(value - computedData.coefficients[order]) <= 1e-12 * Math.max(1, Math.abs(value))), "두 엔진이 같이 읽는 자료의 계수가 셈과 같다(1e-12 안)");
const loaded = LightProbeGroup.createFromJsonText(sharedText).readHarmonics([0.5, 0.5, 0]).readIrradiance([0.48, 0.6, 0.64]);
[0.693262, 0.470154, 0.844462].forEach((value, channel) => checkNear(loaded[channel], value, 0.0005, "자료에서 섞은 바탕빛 " + "rgb"[channel]));
for (const [name, text] of [["꼴 이름", "{\"kind\":\"other\"}"], ["빈 자료", "null"], ["계수의 수", JSON.stringify({ ...JSON.parse(sharedText), counts: [2, 2, 2] })]]) {
	let isThrown = false;
	try {
		LightProbeGroup.createFromJsonText(text);
	}
	catch (error) {
		isThrown = true;
	}
	check(isThrown, "틀린 자료는 던진다: " + name);
}

// 4. 바탕빛 돌리기.
const harmonics = SphericalHarmonics.createFromFunction(([x, y, z]) => [1 + x + 0.5 * x * z, 1 + 0.4 * y * z - 0.3 * x * y, 1 + 0.6 * z * z - 0.2 * x * x + 0.3 * z]);
for (const rotation of [0.7, -2.1]) {
	const vectors = new Float64Array(36);
	harmonics.writeIrradianceVectors(vectors, 1);
	rotateIrradianceVectors(vectors, rotation);
	for (const normal of [[1, 0, 0], [0, 0, 1], [0.6, 0.64, -0.48], [-0.36, -0.8, 0.48]]) {
		const [x, y, z] = normal;
		const basis = [1, y, z, x, x * y, y * z, 3 * z * z - 1, x * z, x * x - y * y];
		const expected = harmonics.readIrradiance([x * Math.cos(rotation) - z * Math.sin(rotation), y, x * Math.sin(rotation) + z * Math.cos(rotation)]);
		for (let channel = 0; channel < 3; channel++) {
			checkNear(basis.reduce((sum, value, index) => sum + value * vectors[index * 4 + channel], 0), expected[channel], 1e-9, "돌린 바탕빛 " + rotation + " " + normal);
		}
	}
}

finish("lightprobegroup");
