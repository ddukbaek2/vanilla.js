//==============================================================================
// glTF 애니메이션의 보간 종류(LINEAR, STEP, CUBICSPLINE) 시험. (node tests/graphics3d/animationinterpolation.test.mjs)
// - 러스트 판 짝: src/graphics3d/skinnedmodel.rs 의 animation_interpolation_modes, src/graphics3d/toon/glbmeshreader.rs 의 cubic_spline_channels,
//   src/experimental/animation3d/tests.rs 의 clip_interpolation_modes.
// - 장면은 tools/animation3dcompare.mjs 의 createInterpolationGlb 가 코드로 짓는 GLB 하나다. 기대값은 glTF 2.0 명세 부록 C 의 표준형 다항식으로 따로 셈한다.
//==============================================================================
import { SkinnedModel, readAnimationSwing, readGlbArrays, writeSkinPose } from "../../import.js";
import * as Experimental from "../../src/experimental/experimental.js";
import { createInterpolationGlb } from "../../tools/animation3dcompare.mjs";
import { check, checkEqual, checkNear, finish } from "../testcheck.mjs";

const E = Experimental;
const { arrayBuffer, times, curveList } = createInterpolationGlb();
const SAMPLE_TIME_LIST = [0, 0.25, 0.3, 0.5, 0.74, 0.75, 0.76, 1, 1.5, 1.95];

//==============================================================================
// 길이를 1 로 맞춘 목록.
//==============================================================================
function normalizeList(valueList) {
	const length = Math.hypot(...valueList);
	return valueList.map((value) => value / length);
}

//==============================================================================
// 명세대로 셈한 기대값. (CUBICSPLINE 은 A t^3 + B t^2 + C t + D, 돌림은 셈한 뒤 정규화)
//==============================================================================
function calculateExpected(curve, interpolation, time) {
	const lastKeyIndex = times.length - 1;
	if (time <= times[0]) {
		return curve.values[0];
	}
	if (time >= times[lastKeyIndex]) {
		return curve.values[lastKeyIndex];
	}
	let keyIndex = 0;
	while (times[keyIndex + 1] <= time) {
		++keyIndex;
	}
	if (interpolation === "STEP") {
		return curve.values[keyIndex];
	}
	const spanDuration = times[keyIndex + 1] - times[keyIndex];
	const factor = (time - times[keyIndex]) / spanDuration;
	const result = curve.values[keyIndex].map((startValue, componentIndex) => {
		const endValue = curve.values[keyIndex + 1][componentIndex];
		const startTangent = curve.outTangents[keyIndex][componentIndex] * spanDuration;
		const endTangent = curve.inTangents[keyIndex + 1][componentIndex] * spanDuration;
		const a = 2 * startValue + startTangent - 2 * endValue + endTangent;
		const b = -3 * startValue - 2 * startTangent + 3 * endValue - endTangent;
		return ((a * factor + b) * factor + startTangent) * factor + startValue;
	});
	return curve.path === "rotation" ? normalizeList(result) : result;
}

//==============================================================================
// 노드의 지금 자세에서 한 갈래 읽기.
//==============================================================================
function readNodeValues(node, path) {
	if (path === "rotation") {
		return [node.currentRotation.x, node.currentRotation.y, node.currentRotation.z, node.currentRotation.w];
	}
	return Array.from(path === "translation" ? node.currentTranslation : node.currentScale);
}

const glbChunks = SkinnedModel.readGlbChunks(arrayBuffer);

// 모델의 재생. (모프 가중치는 GL 없이 드로어블 자리만 넣어 본다)
{
	const skinnedModel = SkinnedModel.createWithoutShaderProgram();
	skinnedModel.interpretContent(glbChunks.json, glbChunks.binaryBuffer);
	const drawable = { nodeIndex: 2, morphWeights: new Float32Array(2) };
	skinnedModel.getDrawableList().push(drawable);
	const animationList = skinnedModel.getAnimationList();
	for (const [animationIndex, interpolation] of [[1, "STEP"], [2, "CUBICSPLINE"]]) {
		for (const time of SAMPLE_TIME_LIST) {
			skinnedModel.sampleAnimation(animationList[animationIndex], time, 1);
			for (const curve of curveList) {
				const actualValues = curve.path === "weights" ? Array.from(drawable.morphWeights) : readNodeValues(skinnedModel.getNodeList()[curve.node], curve.path);
				checkNear(actualValues, calculateExpected(curve, interpolation, time), 1e-6, `모델 ${interpolation} ${curve.path} ${time}`);
			}
		}
	}

	// 키 자리에서의 기울기는 접선이다.
	const step = 1e-4;
	skinnedModel.sampleAnimation(animationList[2], 0.75, 1);
	const keyTranslation = Array.from(skinnedModel.getNodeList()[1].currentTranslation);
	skinnedModel.sampleAnimation(animationList[2], 0.75 + step, 1);
	checkNear(Array.from(skinnedModel.getNodeList()[1].currentTranslation).map((value, index) => (value - keyTranslation[index]) / step), [3, -2, 0], 5e-3, "나가는 접선");
	skinnedModel.sampleAnimation(animationList[2], 0.75 - step, 1);
	checkNear(Array.from(skinnedModel.getNodeList()[1].currentTranslation).map((value, index) => (keyTranslation[index] - value) / step), [-1, 4, 0.5], 5e-3, "들어오는 접선");

	// 적히지 않은 보간은 LINEAR 다.
	const json = JSON.parse(JSON.stringify(glbChunks.json));
	delete json.animations[0].samplers[0].interpolation;
	const defaultModel = SkinnedModel.createWithoutShaderProgram();
	defaultModel.interpretContent(json, glbChunks.binaryBuffer);
	checkEqual(defaultModel.getAnimationList()[0].channels[0].interpolation, "LINEAR", "기본 보간");
	defaultModel.sampleAnimation(defaultModel.getAnimationList()[0], 0.5, 1);
	checkNear(Array.from(defaultModel.getNodeList()[1].currentTranslation), [0.5, 1.5, -0.5], 1e-6, "LINEAR 의 가운데");
}

// AnimationClip3D 는 모델의 재생과 같고, 더하기 클립은 기준과의 차이다.
{
	const skinnedModel = SkinnedModel.createWithoutShaderProgram();
	skinnedModel.interpretContent(glbChunks.json, glbChunks.binaryBuffer);
	const joints = skinnedModel.getNodeList().map((node, nodeIndex) => ({ name: node.name, parentIndex: nodeIndex === 0 ? null : 0, translation: { x: node.baseTranslation[0], y: node.baseTranslation[1], z: node.baseTranslation[2] }, rotation: node.baseRotation, scale: { x: 1, y: 1, z: 1 } }));
	const skeleton = new E.Skeleton3D(joints, [{ jointIndex: 2, weights: [0.25, 0.5] }]);
	const pose = new E.Pose3D(skeleton);
	const expectedPose = new E.Pose3D(skeleton);
	for (const [animationIndex, interpolation] of [[0, "LINEAR"], [1, "STEP"], [2, "CUBICSPLINE"]]) {
		const animation = skinnedModel.getAnimationList()[animationIndex];
		const clip = E.AnimationClip3D.createFromModel(skeleton, skinnedModel, animation.name);
		for (const time of SAMPLE_TIME_LIST) {
			skinnedModel.sampleAnimation(animation, time, 1);
			clip.sample(time / 2, pose);
			for (const curve of curveList) {
				if (curve.path === "weights") {
					if (interpolation !== "LINEAR") {
						checkNear(Array.from(pose.getMorphWeights()), calculateExpected(curve, interpolation, time), 1e-6, `클립 ${interpolation} weights ${time}`);
					}
					continue;
				}
				const valueOffset = 10 + { translation: 0, rotation: 3, scale: 7 }[curve.path];
				const modelValues = readNodeValues(skinnedModel.getNodeList()[1], curve.path);
				const clipValues = Array.from(pose.getValues().subarray(valueOffset, valueOffset + modelValues.length));
				checkNear(clipValues, modelValues, 1e-12, `클립과 모델 ${interpolation} ${curve.path} ${time}`);
			}
		}

		// 더하기 클립을 기준 자세에 다시 얹으면 원래 자세다. (접선도 차이로 바뀌어야 한다)
		const additiveClip = clip.createAdditive(clip, 0.5);
		const additivePose = new E.Pose3D(skeleton);
		for (const time of SAMPLE_TIME_LIST) {
			clip.sample(time / 2, expectedPose);
			additiveClip.sample(time / 2, additivePose);
			clip.sample(0.25, pose);
			pose.addAdditive(additivePose, 1);
			checkNear(Array.from(pose.getMorphWeights()), Array.from(expectedPose.getMorphWeights()), 1e-6, `더하기 ${interpolation} 가중치 ${time}`);
			checkNear(Array.from(pose.getValues().subarray(10, 13)), Array.from(expectedPose.getValues().subarray(10, 13)), 1e-6, `더하기 ${interpolation} 이동 ${time}`);
			checkNear(Array.from(pose.getValues().subarray(17, 20)), Array.from(expectedPose.getValues().subarray(17, 20)), 1e-6, `더하기 ${interpolation} 크기 ${time}`);
			const dot = [13, 14, 15, 16].reduce((sum, index) => sum + pose.getValues()[index] * expectedPose.getValues()[index], 0);
			checkNear(Math.abs(dot), 1, 1e-6, `더하기 ${interpolation} 돌림 ${time}`);
		}
	}
}

// 툰의 GLB 읽기와 자세 쓰기. (뼈 행렬은 이동 x 돌림 x 크기, 가장 벗어난 각은 접선을 돌림으로 보지 않는다)
{
	const skeleton = readGlbArrays(arrayBuffer).skeleton;
	const [translationCurve, rotationCurve, scaleCurve] = curveList;
	const jointMatrices = new Float32Array(32);
	for (const [animationName, interpolation] of [["Step", "STEP"], ["Cubic", "CUBICSPLINE"]]) {
		for (const time of SAMPLE_TIME_LIST) {
			writeSkinPose(skeleton, animationName, time, jointMatrices);
			const [x, y, z, w] = calculateExpected(rotationCurve, interpolation, time);
			const [scaleX, scaleY, scaleZ] = calculateExpected(scaleCurve, interpolation, time);
			const expectedMatrix = [
				(1 - 2 * (y * y + z * z)) * scaleX, 2 * (x * y + w * z) * scaleX, 2 * (x * z - w * y) * scaleX, 0,
				2 * (x * y - w * z) * scaleY, (1 - 2 * (x * x + z * z)) * scaleY, 2 * (y * z + w * x) * scaleY, 0,
				2 * (x * z + w * y) * scaleZ, 2 * (y * z - w * x) * scaleZ, (1 - 2 * (x * x + y * y)) * scaleZ, 0,
				...calculateExpected(translationCurve, interpolation, time), 1,
			];
			checkNear(Array.from(jointMatrices.subarray(16, 32)), expectedMatrix, 1e-5, `툰 ${interpolation} ${time}`);
		}
	}
	const linearSwing = readAnimationSwing(skeleton, "Linear", 1);
	check(linearSwing > 0, "벗어난 각 " + linearSwing);
	checkNear(readAnimationSwing(skeleton, "Cubic", 1), linearSwing, 1e-9, "벗어난 각은 키 값만 본다");
}

finish("tests/graphics3d/animationinterpolation.test.mjs");
