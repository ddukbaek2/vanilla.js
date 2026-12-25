//==============================================================================
// 환경광의 CPU 셈 시험. (node tests/graphics3d/environmentlight.test.mjs)
// - 래디언스 .hdr 풀기: 손으로 지은 바이트(압축하지 않은 줄, 옛 되풀이 압축, 새 되풀이 압축, 아래에서 위로 적은 것)와 깨진 파일.
// - 구면 조화 함수 투영: 답을 식으로 아는 환경(한 색, 한 축으로 변하는 색, 이차로 변하는 색)을 함수와 정거 원통 화소와 큐브 여섯 면 세 길로 지어 견준다.
// - 절차 하늘: 해 자리, 지평선 아래, 노을, 장면 빛의 해를 따르는지.
// - LightEnvironment 의 환경 값과 판 번호, 품질 항목.
// - 러스트 판(vanilla-engine) tests/environmentlight.rs 의 앞쪽이 같은 값과 같은 기준이다.
//==============================================================================
import { HdrImage, LightEnvironment, IndirectMode, ProceduralSky, QualityItem, QualityLevel, QualitySettings, SphericalHarmonics } from "../../import.js";
import { check, checkEqual, checkNear, finish } from "../testcheck.mjs";

//==============================================================================
// 머리글과 화소 바이트로 .hdr 파일 짓기.
//==============================================================================
function createHdrBytes(resolutionLine, pixelBytes, format = "32-bit_rle_rgbe") {
	const header = new TextEncoder().encode("#?RADIANCE\n# made by hand\nFORMAT=" + format + "\nEXPOSURE=2.0\n\n" + resolutionLine + "\n");
	const bytes = new Uint8Array(header.length + pixelBytes.length);
	bytes.set(header);
	bytes.set(pixelBytes, header.length);
	return bytes;
}

//==============================================================================
// 던지는지.
//==============================================================================
function isThrown(callback) {
	try {
		callback();
	}
	catch (error) {
		return true;
	}
	return false;
}

// 1. 래디언스 .hdr. (값은 가수 x 2^(지수 - 136))
const flatImage = HdrImage.decode(createHdrBytes("-Y 2 +X 2", [128, 64, 32, 129, 255, 0, 1, 136, 10, 20, 30, 0, 200, 100, 50, 144]));
checkEqual(flatImage.getWidth(), 2, "너비");
checkEqual(flatImage.getHeight(), 2, "높이");
checkNear(flatImage.getData(), [1, 0.5, 0.25, 1, 255, 0, 1, 1, 0, 0, 0, 1, 51200, 25600, 12800, 1], 0, "압축하지 않은 줄");
const bottomUpImage = HdrImage.decode(createHdrBytes("+Y 2 +X 1", [128, 0, 0, 129, 0, 128, 0, 129]));
checkNear(bottomUpImage.getData(), [0, 1, 0, 1, 1, 0, 0, 1], 0, "아래에서 위로 적은 줄");
const oldRunImage = HdrImage.decode(createHdrBytes("-Y 1 +X 5", [128, 0, 64, 129, 1, 1, 1, 3, 0, 0, 128, 130]));
checkNear(oldRunImage.getData(), [1, 0, 0.5, 1, 1, 0, 0.5, 1, 1, 0, 0.5, 1, 1, 0, 0.5, 1, 0, 0, 2, 1], 0, "옛 되풀이 압축");
// 너비 10: 빨강은 128 이 열 번, 초록은 0 ~ 9 그대로, 파랑은 7 이 네 번과 0 이 여섯 번, 지수는 136 이 열 번.
const packedBytes = [2, 2, 0, 10, 138, 128, 10, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 132, 7, 134, 0, 138, 136];
const packedImage = HdrImage.decode(createHdrBytes("-Y 1 +X 10", packedBytes));
for (let column = 0; column < 10; column++) {
	checkNear(packedImage.getData().slice(column * 4, column * 4 + 4), [128, column, column < 4 ? 7 : 0, 1], 0, "새 되풀이 압축 " + column);
}
check(isThrown(() => HdrImage.decode(new Uint8Array([1, 2, 3, 10]))), "머리글이 아닌 것");
check(isThrown(() => HdrImage.decode(createHdrBytes("-Y 1 +X 1", [1, 2, 3, 4], "32-bit_rle_xyze"))), "XYZ 색 파일");
check(isThrown(() => HdrImage.decode(createHdrBytes("-Y 2 +X 2", [1, 2, 3, 4]))), "끊긴 화소");
check(isThrown(() => HdrImage.decode(createHdrBytes("-Y 1 +X 10", [2, 2, 0, 10, 139, 128]))), "넘치는 되풀이");
check(isThrown(() => HdrImage.decode(createHdrBytes("+X 1 -Y 1", [1, 2, 3, 4]))), "돌린 그림");

// 2. 구면 조화 함수. (확산 빛 ÷π 의 답: 상수 c 는 c, a + b y 는 a + 2/3 b y, x^2 은 1/3 + (x^2 - 1/3) / 4)
const caseList = [
	{ name: "한 색", readColor: () => [0.5, 1, 3], readExpected: () => [0.5, 1, 3], tolerance: 0.003 },
	{ name: "축마다 변하는 색", readColor: ([x, y, z]) => [1 + 0.5 * x, 1 + 0.5 * y, 1 + 0.5 * z], readExpected: ([x, y, z]) => [1 + x / 3, 1 + y / 3, 1 + z / 3], tolerance: 0.002 },
	{ name: "이차로 변하는 색", readColor: ([x, y, z]) => [x * x, x * y + 1, z * z], readExpected: ([x, y, z]) => [1 / 3 + (x * x - 1 / 3) / 4, x * y / 4 + 1, 1 / 3 + (z * z - 1 / 3) / 4], tolerance: 0.003 },
];
const directionList = [[1, 0, 0], [0, 1, 0], [0, 0, -1], [0.6, 0, -0.8], [-0.48, 0.6, 0.64]];
for (const { name, readColor, readExpected, tolerance } of caseList) {
	const width = 64;
	const height = 32;
	const planeData = new Float32Array(width * height * 4);
	for (let row = 0; row < height; row++) {
		for (let column = 0; column < width; column++) {
			const polar = (row + 0.5) / height * Math.PI;
			const azimuth = ((column + 0.5) / width - 0.5) * 2 * Math.PI;
			planeData.set([...readColor([Math.sin(polar) * Math.sin(azimuth), Math.cos(polar), -Math.sin(polar) * Math.cos(azimuth)]), 1], (row * width + column) * 4);
		}
	}
	const size = 16;
	const faceDirectionList = [(s, t) => [1, -t, -s], (s, t) => [-1, -t, s], (s, t) => [s, 1, t], (s, t) => [s, -1, -t], (s, t) => [s, -t, 1], (s, t) => [-s, -t, -1]];
	const faceDataList = faceDirectionList.map((readDirection) => {
		const data = new Float32Array(size * size * 4);
		for (let row = 0; row < size; row++) {
			for (let column = 0; column < size; column++) {
				const direction = readDirection(2 * (column + 0.5) / size - 1, 2 * (row + 0.5) / size - 1);
				const length = Math.hypot(...direction);
				data.set([...readColor(direction.map((value) => value / length)), 1], (row * size + column) * 4);
			}
		}
		return data;
	});
	const harmonicsList = { 함수: SphericalHarmonics.createFromFunction(readColor), 정거원통: SphericalHarmonics.createFromEquirectangular(planeData, width, height), 큐브: SphericalHarmonics.createFromCubeFaces(faceDataList, size) };
	for (const [path, harmonics] of Object.entries(harmonicsList)) {
		const vectors = new Float32Array(36);
		harmonics.writeIrradianceVectors(vectors, 2);
		for (const direction of directionList) {
			checkNear(harmonics.readIrradiance(direction), readExpected(direction), tolerance, name + " " + path + " 확산 " + direction);
			checkNear(harmonics.readRadiance(direction), readColor(direction), tolerance * 3, name + " " + path + " 되살림 " + direction);
			const [x, y, z] = direction;
			const basisList = [1, y, z, x, x * y, y * z, 3 * z * z - 1, x * z, x * x - y * y];
			const shaderColor = [0, 1, 2].map((channel) => basisList.reduce((sum, basis, index) => sum + vectors[index * 4 + channel] * basis, 0) / 2);
			checkNear(shaderColor, harmonics.readIrradiance(direction), 0.00001, name + " " + path + " 셰이더 벡터 " + direction);
		}
	}
}

// 3. 절차 하늘.
const sky = new ProceduralSky();
check(sky.isSunFollowing(), "처음에는 장면 빛의 해를 따른다");
sky.setSunDirection([0, -1, 1]);
check(!sky.isSunFollowing(), "해 방향을 정하면 따르지 않는다");
const toSun = [0, Math.SQRT1_2, -Math.SQRT1_2];
check(sky.readRadiance(toSun, true)[0] > 15 && sky.readRadiance(toSun)[0] < 1.5, "해 원반은 달라고 할 때만");
check(sky.readRadiance([0, Math.SQRT1_2, Math.SQRT1_2], true)[0] < 0.3, "해 반대쪽에는 원반이 없다");
checkNear(sky.readRadiance([0, -1, 0]), sky.getGroundColor(), 0.0001, "지평선 아래는 땅 색");
checkNear(sky.readRadiance([1, 0, 0]), [0.55 + 0.4 * 0.25 / 64, 0.7 + 0.4 * 0.93 * 0, 0.86], 0.01, "낮의 지평선 색");
const skyVersion = sky.getVersion();
sky.setSunDirection([0, -0.05, 1]);
check(sky.getVersion() > skyVersion, "해를 옮기면 판 번호가 오른다");
const sunsetColor = sky.readRadiance([0, 0, -1]);
check(sunsetColor[0] > sunsetColor[2] * 2, "해가 낮으면 해 쪽 지평선이 노을 색 " + sunsetColor);
const awayColor = sky.readRadiance([0, 0, 1]);
check(awayColor[0] / awayColor[2] < sunsetColor[0] / sunsetColor[2] * 0.6, "해 반대쪽은 덜 물든다 " + awayColor);
sky.setSunDirection([0, 0.5, 1]);
check(sky.readRadiance([0, 1, 0])[2] < 0.02, "해가 지면 어둡다");
const sameVersion = sky.getVersion();
sky.setSunDirection([0, 0.5, 1]);
checkEqual(sky.getVersion(), sameVersion, "같은 해 방향은 판 번호를 올리지 않는다");

// 4. 장면 빛의 환경 값.
const lightEnvironment = new LightEnvironment();
checkEqual(lightEnvironment.getEnvironmentMap(), null, "처음에는 환경맵이 없다");
checkEqual(lightEnvironment.readActiveIndirectMode(), IndirectMode.hemisphere, "환경맵이 없으면 반구");
check(!lightEnvironment.isReflectionActive() && !lightEnvironment.isSkyVisible(), "처음에는 반사도 하늘도 없다");
const lightVersion = lightEnvironment.getVersion();
const environmentVersion = lightEnvironment.getEnvironmentVersion();
lightEnvironment.setEnvironmentRotation(1.5);
lightEnvironment.setEnvironmentExposure(-1);
lightEnvironment.setReflectionIntensity(0.5);
checkEqual(lightEnvironment.getVersion(), lightVersion, "환경 값은 빛 판 번호를 올리지 않는다");
checkEqual(lightEnvironment.getEnvironmentVersion(), environmentVersion + 3, "환경 판 번호");
checkEqual(lightEnvironment.getEnvironmentExposure(), 0, "노출은 0 아래로 내려가지 않는다");
lightEnvironment.setSkyBlur(3);
checkEqual(lightEnvironment.getSkyBlur(), 1, "흐림은 1 까지");
lightEnvironment.setIndirectMode(IndirectMode.lightmap);
checkEqual(lightEnvironment.getIndirectMode(), IndirectMode.sphericalHarmonics, "갖추지 않은 길은 무시한다");

// 5. 품질 항목. (낮음은 반사를 끄고 큐브를 줄인다, 장면 빛은 따르다가 직접 정하면 따르지 않는다)
const qualitySettings = new QualitySettings(QualityLevel.low);
checkEqual(qualitySettings.getValue(QualityItem.environmentReflection), false, "낮음은 반사 없음");
checkEqual(qualitySettings.getValue(QualityItem.environmentReflectionResolution), 64, "낮음의 반사 큐브");
globalThis.vanillaEngine = { getQualitySettings: () => qualitySettings };
lightEnvironment.followQualitySettings();
check(!lightEnvironment.isReflectionEnabled(), "낮음을 따라 반사를 끈다");
lightEnvironment.setReflectionEnabled(true);
qualitySettings.setValue(QualityItem.pointLightLimit, 3);
lightEnvironment.followQualitySettings();
check(lightEnvironment.isReflectionEnabled() && lightEnvironment.getPointLightLimit() === 3, "직접 정한 반사는 품질을 따르지 않는다");
lightEnvironment.setQualityFollowing(QualityItem.environmentReflection, true);
lightEnvironment.followQualitySettings();
check(!lightEnvironment.isReflectionEnabled() && lightEnvironment.isQualityFollowing(QualityItem.environmentReflection), "다시 따르면 꺼진다");
delete globalThis.vanillaEngine;

finish("environmentlight");
