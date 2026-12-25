//==============================================================================
// 3D 뼈대 애니메이션 초안 시험. (node tests/experimental/animation3d.test.mjs)
// - 러스트 판 src/experimental/animation3d/tests.rs 와 같은 장면, 같은 기준을 본다.
// - 두 엔진의 수 견주기는 tools/animation3dcompare.mjs --check 로 따로 본다. (러스트 판 comparison.txt)
//==============================================================================
import fs from "node:fs";
import path from "node:path";
import url from "node:url";
import { SkinnedModel, Vector3, Quaternion, AnimationConditionMode } from "../../import.js";
import * as Experimental from "../../src/experimental/experimental.js";
import { check, checkEqual, checkNear } from "../testcheck.mjs";

const E = Experimental;
const repositoryPath = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "../..");
let sectionCount = 0;

//==============================================================================
// 시험 하나 돌리기.
//==============================================================================
function runSection(name, runTest) {
	runTest();
	sectionCount++;
	console.log("통과: " + name);
}

//==============================================================================
// 관절 서술 하나.
//==============================================================================
function createJoint(name, parentIndex, x, y, z, rotation = Quaternion.identity()) {
	return { name: name, parentIndex: parentIndex, translation: Vector3.create(x, y, z), rotation: rotation, scale: Vector3.one() };
}

//==============================================================================
// 몸통, 척추, 머리, 다리의 작은 뼈대.
//==============================================================================
function createBodySkeleton() {
	return new E.Skeleton3D([createJoint("root", null, 0, 0, 0), createJoint("hips", 0, 0, 1, 0), createJoint("spine", 1, 0, 0.3, 0), createJoint("head", 2, 0, 0.4, 0), createJoint("leg", 1, 0.1, 0, 0)]);
}

//==============================================================================
// 여우 모델 읽기. (GL 없이)
//==============================================================================
function loadFoxModel() {
	const bytes = fs.readFileSync(path.join(repositoryPath, "examples/ancientmountain/assets/fox.glb"));
	const glbChunks = SkinnedModel.readGlbChunks(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length));
	const skinnedModel = SkinnedModel.createWithoutShaderProgram();
	skinnedModel.interpretContent(glbChunks.json, glbChunks.binaryBuffer);
	return skinnedModel;
}

//==============================================================================
// 배열의 합.
//==============================================================================
function sumList(valueList) {
	return valueList.reduce((sum, value) => sum + value, 0);
}

// 뼈대: 부모가 먼저 오는 차례, 사슬, 고리 끊기.
runSection("뼈대의 차례와 사슬", () => {
	const skeleton = new E.Skeleton3D([createJoint("tip", 2, 0, 1, 0), createJoint("root", null, 0, 0, 0), createJoint("middle", 1, 0, 1, 0)]);
	checkEqual(skeleton.getJointOrder().join(","), "1,2,0", "부모 먼저");
	checkEqual(skeleton.getJointChain(1, 0).join(","), "1,2,0", "사슬");
	checkEqual(skeleton.getJointChain(0, 1).length, 0, "자손이 아니면 빈 사슬");
	checkEqual(skeleton.findJointIndex("none"), null, "없는 이름");
	const loopSkeleton = new E.Skeleton3D([createJoint("a", 1, 0, 0, 0), createJoint("b", 0, 0, 0, 0)]);
	checkEqual(loopSkeleton.getJointOrder().length, 2, "고리도 모두 든다");
	check(loopSkeleton.getParentIndex(0) === null || loopSkeleton.getParentIndex(1) === null, "고리는 끊는다");
	const pose = new E.Pose3D(createBodySkeleton());
	checkNear([pose.getModelPosition(3).x, pose.getModelPosition(3).y, pose.getModelPosition(3).z], [0, 1.7, 0], 1e-12, "머리의 모델 공간 자리");
	pose.setJointRotation(1, Quaternion.createFromEuler(0, 0, Math.PI / 2));
	checkNear([pose.getModelPosition(3).x, pose.getModelPosition(3).y, pose.getModelPosition(3).z], [-0.7, 1, 0], 1e-12, "돌린 뒤의 자리");
	pose.setModelRotation(3, Quaternion.identity());
	const headRotation = pose.getModelRotation(3);
	checkNear([headRotation.x, headRotation.y, headRotation.z, Math.abs(headRotation.w)], [0, 0, 0, 1], 1e-12, "모델 공간 돌림으로 설정");
});

// 클립의 자세가 SkinnedModel 재생과 같다.
runSection("클립 풀기는 SkinnedModel 재생과 같다", () => {
	const skinnedModel = loadFoxModel();
	const poseModel = loadFoxModel();
	const skeleton = E.Skeleton3D.createFromModel(skinnedModel);
	for (const clipName of ["Survey", "Walk", "Run"]) {
		const clip = E.AnimationClip3D.createFromModel(skeleton, skinnedModel, clipName);
		skinnedModel.playAnimation(clipName, 0);
		const pose = new E.Pose3D(skeleton);
		let time = 0;
		for (let frameIndex = 0; frameIndex < 90; ++frameIndex) {
			skinnedModel.update(1 / 24);
			time += 1 / 24;
			clip.sample(time / clip.getDuration(), pose);
			pose.applyTo(poseModel);
			checkNear(poseModel.getSkinList()[0].jointMatrixArray, skinnedModel.getSkinList()[0].jointMatrixArray, 2e-4, clipName + " " + frameIndex);
		}
	}
	checkEqual(E.AnimationClip3D.createFromModel(skeleton, skinnedModel, "none"), null, "없는 클립");
	poseModel.applyPose([]);
	checkEqual(poseModel.getNodeList()[4].currentTranslation[1], poseModel.getNodeList()[4].baseTranslation[1], "모자란 노드는 기본 포즈");
});

// 섞기: 양 끝, 가까운 쪽, 마스크.
runSection("섞기의 양 끝과 가까운 쪽 회전", () => {
	const skeleton = createBodySkeleton();
	const firstPose = new E.Pose3D(skeleton);
	const secondPose = new E.Pose3D(skeleton);
	const turn = Quaternion.createFromEuler(0, 0.9, 0);
	secondPose.setJointTranslation(1, Vector3.create(1, 3, -2));
	secondPose.setJointRotation(2, Quaternion.create(-turn.x, -turn.y, -turn.z, -turn.w));
	secondPose.setJointScale(3, Vector3.create(2, 2, 2));
	const pose = new E.Pose3D(skeleton);
	pose.copyFrom(firstPose);
	pose.blend(secondPose, 0);
	checkNear(pose.getValues(), firstPose.getValues(), 0, "0 이면 그대로");
	pose.blend(secondPose, 1);
	checkNear(pose.getValues(), secondPose.getValues(), 0, "1 이면 다른 자세");
	pose.copyFrom(firstPose);
	pose.blend(secondPose, 0.5);
	const halfRotation = pose.getJointRotation(2);
	checkNear([halfRotation.y, halfRotation.w], [Math.sin(0.225), Math.cos(0.225)], 1e-12, "부호가 반대여도 가까운 쪽의 반");
	checkNear(pose.getJointScale(3).x, 1.5, 1e-12, "크기의 반");
	checkNear(pose.getJointTranslation(1).y, 2, 1e-12, "이동의 반");

	// 여럿 섞기는 넣은 차례와 상관없이 같은 평균이다. (이동과 크기)
	const thirdPose = new E.Pose3D(skeleton);
	thirdPose.setJointTranslation(1, Vector3.create(-4, 0, 6));
	pose.beginAccumulation();
	pose.accumulate(firstPose, 0.5);
	pose.accumulate(secondPose, 0.25);
	pose.accumulate(thirdPose, 0.25);
	check(pose.finishAccumulation(), "쌓은 것이 있다");
	checkNear([pose.getJointTranslation(1).x, pose.getJointTranslation(1).y, pose.getJointTranslation(1).z], [-0.75, 1.25, 1], 1e-12, "무게 평균");
	const averageLength = Math.hypot(0.75 + 0.25 * Math.cos(0.45), 0.25 * Math.sin(0.45));
	checkNear([pose.getJointRotation(2).y, pose.getJointRotation(2).w], [0.25 * Math.sin(0.45) / averageLength, (0.75 + 0.25 * Math.cos(0.45)) / averageLength], 1e-12, "부호가 반대인 회전도 가까운 쪽으로 쌓는다");
});

runSection("마스크 밖의 뼈는 그대로다", () => {
	const skeleton = createBodySkeleton();
	const mask = new E.PoseMask3D(skeleton);
	mask.setBranchWeight(skeleton.findJointIndex("spine"), 1);
	mask.setJointWeight(skeleton.findJointIndex("head"), 0.5);
	checkEqual(Array.from(mask.getWeights()).join(","), "0,0,1,0.5,0", "가지의 몫");
	const basePose = new E.Pose3D(skeleton);
	const upperPose = new E.Pose3D(skeleton);
	for (let jointIndex = 0; jointIndex < 5; ++jointIndex) {
		upperPose.setJointTranslation(jointIndex, Vector3.create(5, 5, 5));
		upperPose.setJointRotation(jointIndex, Quaternion.createFromEuler(1, 0.3, -0.4));
	}
	const pose = new E.Pose3D(skeleton);
	pose.blend(upperPose, 1, mask);
	for (const jointIndex of [0, 1, 4]) {
		checkNear(pose.getValues().subarray(jointIndex * 10, jointIndex * 10 + 10), basePose.getValues().subarray(jointIndex * 10, jointIndex * 10 + 10), 0, "마스크 밖 " + jointIndex);
	}
	checkNear(pose.getValues().subarray(20, 30), upperPose.getValues().subarray(20, 30), 0, "마스크 안");
	checkNear(pose.getJointTranslation(3).x, 2.5, 1e-12, "반만 든 뼈");
	const additivePose = new E.Pose3D(skeleton);
	additivePose.copyFrom(upperPose);
	additivePose.makeAdditive(basePose);
	pose.setToBind();
	pose.addAdditive(additivePose, 1, mask);
	checkNear(pose.getValues().subarray(0, 20), basePose.getValues().subarray(0, 20), 0, "더하기도 마스크 밖은 그대로");
});

runSection("더하기 자세", () => {
	const skeleton = createBodySkeleton();
	const pose = new E.Pose3D(skeleton);
	for (let jointIndex = 0; jointIndex < 5; ++jointIndex) {
		pose.setJointTranslation(jointIndex, Vector3.create(0.1 * jointIndex, 1.7, -0.3));
		pose.setJointRotation(jointIndex, Quaternion.createFromEuler(0.2 * jointIndex, -0.7, 0.4));
		pose.setJointScale(jointIndex, Vector3.create(1.1, 0.9, 1.3));
	}
	const originalPose = new E.Pose3D(skeleton);
	originalPose.copyFrom(pose);
	const zeroPose = new E.Pose3D(skeleton);
	zeroPose.setToAdditiveIdentity();
	pose.addAdditive(zeroPose, 1);
	checkNear(pose.getValues(), originalPose.getValues(), 0, "차이 없는 자세를 얹으면 그대로");
	const targetPose = new E.Pose3D(skeleton);
	targetPose.setJointRotation(1, Quaternion.createFromEuler(-0.5, 1.2, 0.1));
	targetPose.setJointTranslation(2, Vector3.create(3, 2, 1));
	const differencePose = new E.Pose3D(skeleton);
	differencePose.copyFrom(targetPose);
	differencePose.makeAdditive(originalPose);
	pose.addAdditive(differencePose, 0);
	checkNear(pose.getValues(), originalPose.getValues(), 0, "무게 0 이면 그대로");
	pose.addAdditive(differencePose, 1);
	checkNear(pose.getValues(), targetPose.getValues(), 1e-12, "차이를 다 얹으면 바란 자세");

	// 더하기 클립은 어느 시각에서나 기준 + 차이가 원래 클립이다.
	const clip = new E.AnimationClip3D(skeleton, "wave", 1, [
		{ nodeIndex: 2, path: "rotation", times: [0, 0.4, 1], values: [0, 0, 0, 1, Math.sin(0.6), 0, 0, Math.cos(0.6), 0, Math.sin(0.2), 0, Math.cos(0.2)] },
		{ nodeIndex: 2, path: "translation", times: [0, 1], values: [1, 2, 3, 4, 5, 6] },
		{ nodeIndex: 3, path: "scale", times: [0, 1], values: [1, 2, 1, 3, 1, 1] },
	]);
	const additiveClip = clip.createAdditive(clip, 0.3);
	check(additiveClip.isAdditive() && !clip.isAdditive(), "더하기 표시");
	const referencePose = new E.Pose3D(skeleton);
	const additivePose = new E.Pose3D(skeleton);
	const expectedPose = new E.Pose3D(skeleton);
	for (const ratio of [0, 0.2, 0.4, 0.77]) {
		clip.sample(0.3, referencePose);
		additiveClip.sample(ratio, additivePose);
		referencePose.addAdditive(additivePose, 1);
		clip.sample(ratio, expectedPose);
		checkNear(referencePose.getValues(), expectedPose.getValues(), 1e-12, "기준 + 차이 " + ratio);
	}
});

runSection("모프 가중치: 클립이 움직인 자리만 섞이고 걸린다", () => {
	// 얼굴(관절 1, 타깃 둘)과 귀(관절 2, 타깃 하나).
	const skeleton = new E.Skeleton3D([createJoint("body", null, 0, 0, 0), createJoint("face", 0, 0, 1, 0), createJoint("ear", 1, 0, 0.1, 0)], [{ jointIndex: 1, weights: [0.25, 0] }, { jointIndex: 2, weights: [0.5] }]);
	const smileClip = new E.AnimationClip3D(skeleton, "smile", 1, [{ nodeIndex: 1, path: "weights", times: [0, 1], values: [0, 0, 1, 0.5] }]);
	const pose = new E.Pose3D(skeleton);
	smileClip.sample(0.5, pose);
	checkNear(pose.getMorphWeights(), [0.5, 0.25, 0.5], 1e-12, "클립의 가중치, 없는 자리는 처음 값");
	check(pose.isMorphDriven(0) && !pose.isMorphDriven(1), "움직인 자리");
	const blendedPose = new E.Pose3D(skeleton);
	blendedPose.blend(pose, 0.5);
	checkNear(blendedPose.getMorphWeights(), [0.375, 0.125, 0.5], 1e-12, "반만 섞기");
	const faceMask = new E.PoseMask3D(skeleton);
	blendedPose.blend(pose, 1, faceMask);
	checkNear(blendedPose.getMorphWeights(), [0.375, 0.125, 0.5], 0, "마스크 밖이면 그대로");
	const additivePose = new E.Pose3D(skeleton);
	smileClip.getAdditiveClip().sample(0.5, additivePose);
	const basePose = new E.Pose3D(skeleton);
	basePose.addAdditive(additivePose, 0.5);
	checkNear(basePose.getMorphWeights(), [0.5, 0.125, 0.5], 1e-12, "첫 자세와의 차이를 반만 얹기");
	basePose.beginAccumulation();
	basePose.accumulate(new E.Pose3D(skeleton), 1);
	basePose.accumulate(pose, 1);
	basePose.finishAccumulation();
	checkNear(basePose.getMorphWeights(), [0.375, 0.125, 0.5], 1e-12, "여럿 섞기");
	check(basePose.isMorphDriven(0) && !basePose.isMorphDriven(1), "하나라도 움직였으면 움직인 자리");

	// 모델에는 움직인 자리만 걸어, 코드가 정한 표정은 남는다.
	const drawableList = [{ nodeIndex: 1, morphWeights: new Float32Array([0.9, 0.9]) }, { nodeIndex: 1, morphWeights: new Float32Array(2) }, { nodeIndex: 2, morphWeights: new Float32Array([0.7]) }];
	let appliedLength = 0;
	pose.applyTo({ getDrawableList: () => drawableList, applyPose: (values) => { appliedLength = values.length; } });
	checkNear([...drawableList[0].morphWeights, ...drawableList[1].morphWeights, ...drawableList[2].morphWeights], [0.5, 0.25, 0.5, 0.25, 0.7], 1e-6, "걸린 가중치");
	checkEqual(appliedLength, 30, "자세도 건다");
});

// 블렌드 트리의 무게.
runSection("1 차원 무게", () => {
	const skeleton = createBodySkeleton();
	const createClip = (name, duration) => new E.AnimationClip3D(skeleton, name, duration, []);
	const tree = new E.BlendTree3D(E.BlendTreeType3D.oneDimensional);
	tree.addChild(createClip("run", 0.8), 4);
	tree.addChild(createClip("idle", 2), 0);
	tree.addChild(createClip("walk", 1.2), 1);
	checkNear(tree.calculateWeights([-3]), [0, 1, 0], 0, "맨 아래 밖");
	checkNear(tree.calculateWeights([9]), [1, 0, 0], 0, "맨 위 밖");
	checkNear(tree.calculateWeights([1]), [0, 0, 1], 0, "기준 값 위");
	checkNear(tree.calculateWeights([2.5]), [0.5, 0, 0.5], 1e-12, "사이");
	for (let step = 0; step <= 100; ++step) {
		checkNear(sumList(tree.calculateWeights([step * 0.05])), 1, 1e-12, "합은 1");
	}
});

runSection("2 차원 무게의 합, 점 위, 이어짐", () => {
	const skeleton = createBodySkeleton();
	const createClip = (name) => new E.AnimationClip3D(skeleton, name, 1, []);
	const directionTree = new E.BlendTree3D(E.BlendTreeType3D.twoDimensional);
	const gridTree = new E.BlendTree3D(E.BlendTreeType3D.twoDimensional);
	const scatteredTree = new E.BlendTree3D(E.BlendTreeType3D.twoDimensional);
	const directionPointList = [[0, 0]];
	for (let index = 0; index < 8; ++index) {
		directionPointList.push([Math.cos(index * Math.PI / 4), Math.sin(index * Math.PI / 4)]);
	}
	const gridPointList = [];
	for (let row = -1; row <= 1; ++row) {
		for (let column = -1; column <= 1; ++column) {
			gridPointList.push([column, row]);
		}
	}
	const scatteredPointList = [[0, 0], [2, 0.3], [-1.1, 0.8], [0.4, 1.9], [-0.5, -1.7], [1.3, -0.9], [0.6, 0.7]];
	const treeList = [[directionTree, directionPointList], [gridTree, gridPointList], [scatteredTree, scatteredPointList]];
	for (const [tree, pointList] of treeList) {
		for (const point of pointList) {
			tree.addChild(createClip("clip"), point[0], point[1]);
		}
		for (let pointIndex = 0; pointIndex < pointList.length; ++pointIndex) {
			checkNear(tree.calculateWeights(pointList[pointIndex])[pointIndex], 1, 1e-9, "점 위에서는 그 자식만 " + pointIndex);
		}
		// 원과 나선을 잘게 돌며 무게가 끊기지 않는지, 합이 1 인지, 많아야 셋인지.
		let previousWeightList = null;
		let largestJump = 0;
		for (let step = 0; step <= 6000; ++step) {
			const angle = step * 0.013;
			const radius = 2.6 * step / 6000;
			const weightList = tree.calculateWeights([Math.cos(angle) * radius, Math.sin(angle) * radius]);
			checkNear(sumList(weightList), 1, 1e-9, "합은 1");
			check(weightList.filter((weight) => weight > 0).length <= 3, "많아야 셋");
			check(weightList.every((weight) => weight >= 0), "음수 없음");
			if (previousWeightList !== null) {
				largestJump = Math.max(largestJump, ...weightList.map((weight, index) => Math.abs(weight - previousWeightList[index])));
			}
			previousWeightList = weightList;
		}
		check(largestJump < 0.09, "무게가 이어진다: " + largestJump);
	}
	// 삼각형 안에서는 무게로 평균한 점이 매개변수의 점이다.
	const weightList = scatteredTree.calculateWeights([0.31, 0.42]);
	const averageX = sumList(weightList.map((weight, index) => weight * scatteredPointList[index][0]));
	const averageY = sumList(weightList.map((weight, index) => weight * scatteredPointList[index][1]));
	checkNear([averageX, averageY], [0.31, 0.42], 1e-12, "무게중심 좌표");

	// 한 줄에 놓인 점과 점 하나.
	const lineTree = new E.BlendTree3D(E.BlendTreeType3D.twoDimensional);
	lineTree.addChild(createClip("only"), 3, 3);
	checkNear(lineTree.calculateWeights([0, 0]), [1], 0, "점 하나");
	lineTree.addChild(createClip("back"), 0, -1);
	lineTree.addChild(createClip("same"), 3, 3);
	checkNear(lineTree.calculateWeights([1.5, 1]), [0.5, 0.5, 0], 1e-12, "한 줄, 겹친 점은 먼저 것");
	const nestedLineTree = new E.BlendTree3D(E.BlendTreeType3D.twoDimensional);
	for (const y of [1, -1, 0]) {
		nestedLineTree.addChild(createClip("line"), 0, y);
	}
	checkNear(nestedLineTree.calculateWeights([4, 0.25]), [0.25, 0, 0.75], 1e-12, "세로 한 줄은 이웃 둘");
});

runSection("직접 무게와 겹친 트리", () => {
	const skeleton = createBodySkeleton();
	const createClip = (name, duration, x) => new E.AnimationClip3D(skeleton, name, duration, [{ nodeIndex: 0, path: "translation", times: [0], values: [x, 0, 0] }]);
	const directTree = new E.BlendTree3D(E.BlendTreeType3D.direct);
	directTree.addDirectChild(createClip("a", 1, 10), "a");
	directTree.addDirectChild(createClip("b", 3, 20), "b");
	checkNear(directTree.calculateWeights([2, 6]), [0.25, 0.75], 1e-12, "합이 1 이 되게");
	checkNear(directTree.calculateWeights([-1, 0]), [0, 0], 0, "모두 0 이면 0");
	const speedTree = new E.BlendTree3D(E.BlendTreeType3D.oneDimensional);
	speedTree.setParameterNames("speed");
	speedTree.addChild(createClip("slow", 2, 100), 0);
	speedTree.setChildSpeed(speedTree.addChild(directTree, 1), 2);
	const animator = new E.Animator3D(skeleton);
	animator.getLayer(0).addState(new E.AnimationState3D("move", speedTree));
	animator.setFloat("speed", 0.5);
	animator.setFloat("a", 1);
	animator.setFloat("b", 1);
	animator.update(0.75);
	checkNear(animator.getPose().getJointTranslation(0).x, 0.5 * 100 + 0.25 * 10 + 0.25 * 20, 1e-12, "겹친 트리의 무게는 곱");
	checkNear(animator.getLayer(0).getCurrentNormalizedTime(), 0.75 / (0.5 * 2 + 0.25 * 0.5 + 0.25 * 1.5), 1e-12, "한 바퀴 길이는 (길이 / 속도) 의 무게 평균");
});

runSection("길이가 다른 클립의 발 맞춤", () => {
	const skeleton = createBodySkeleton();
	// 두 클립 모두 반 바퀴에 발이 가장 높다. 길이만 다르다.
	const createStepClip = (name, duration) => new E.AnimationClip3D(skeleton, name, duration, [{ nodeIndex: 4, path: "translation", times: [0, duration / 2, duration], values: [0, 0, 0, 0, 1, 0, 0, 0, 0] }]);
	const tree = new E.BlendTree3D(E.BlendTreeType3D.oneDimensional);
	tree.setParameterNames("speed");
	tree.addChild(createStepClip("walk", 1.2), 0);
	tree.addChild(createStepClip("run", 0.6), 1);
	const animator = new E.Animator3D(skeleton);
	animator.getLayer(0).addState(new E.AnimationState3D("move", tree));
	for (let frameIndex = 0; frameIndex < 400; ++frameIndex) {
		animator.setFloat("speed", 0.5 + 0.5 * Math.sin(frameIndex * 0.05));
		animator.update(1 / 60);
		const normalizedTime = animator.getLayer(0).getCurrentNormalizedTime();
		const cycle = normalizedTime - Math.floor(normalizedTime);
		checkNear(animator.getPose().getJointTranslation(4).y, cycle < 0.5 ? cycle * 2 : 2 - cycle * 2, 1e-9, "섞어도 발 높이는 한 클립과 같다");
	}
	// 시작 어긋남: 반 바퀴 민 클립은 처음부터 가장 높다.
	const offsetClip = createStepClip("offset", 1);
	offsetClip.setCycleOffset(0.5);
	const pose = new E.Pose3D(skeleton);
	offsetClip.sample(0, pose);
	checkNear(pose.getJointTranslation(4).y, 1, 1e-12, "시작 어긋남");
});

// 상태 기계.
runSection("전이의 조건, 종료 시각, 겹치는 시간", () => {
	const skeleton = createBodySkeleton();
	const createClip = (name, duration, x) => new E.AnimationClip3D(skeleton, name, duration, [{ nodeIndex: 0, path: "translation", times: [0], values: [x, 0, 0] }]);
	const animator = new E.Animator3D(skeleton);
	const layer = animator.getLayer(0);
	const idleIndex = layer.addState(new E.AnimationState3D("idle", createClip("idle", 1, 0)));
	const runIndex = layer.addState(new E.AnimationState3D("run", createClip("run", 0.5, 8)));
	const hitClip = createClip("hit", 0.4, -8);
	hitClip.setLoop(false);
	const hitIndex = layer.addState(new E.AnimationState3D("hit", hitClip));
	checkEqual(layer.findStateIndex("hit"), hitIndex, "이름으로 찾기");
	const toRun = new E.AnimationTransition3D(idleIndex, runIndex);
	toRun.setDuration(0.2);
	toRun.addCondition("speed", AnimationConditionMode.greater, 1);
	layer.addTransition(toRun);
	const toHit = new E.AnimationTransition3D(null, hitIndex);
	toHit.addCondition("hit", AnimationConditionMode.if);
	layer.addTransition(toHit);
	const toIdle = new E.AnimationTransition3D(hitIndex, idleIndex);
	toIdle.setExitTime(1);
	toIdle.setDuration(0.1);
	layer.addTransition(toIdle);

	animator.update(0.1);
	check(!layer.isInTransition(), "조건이 안 맞으면 그대로");
	animator.setFloat("speed", 2);
	animator.update(0.1);
	check(layer.isInTransition() && layer.getNextStateIndex() === runIndex && layer.getTransitionWeight() === 0, "막 탄 전이의 무게는 0");
	checkNear(animator.getPose().getJointTranslation(0).x, 0, 1e-12, "막 탔을 때는 앞 상태");
	animator.update(0.05);
	checkNear(animator.getPose().getJointTranslation(0).x, 2, 1e-12, "겹치는 시간의 4 분의 1");
	animator.setTrigger("hit");
	animator.update(0.05);
	check(layer.getNextStateIndex() === runIndex && animator.getTrigger("hit"), "끊을 수 없는 전이 중에는 보지 않고 트리거도 남는다");
	animator.update(0.1);
	checkEqual(layer.getCurrentStateIndex(), hitIndex, "섞기가 끝난 갱신에서 바로 다음 전이");
	check(!animator.getTrigger("hit"), "탄 전이의 트리거는 풀린다");
	animator.update(0.3);
	checkEqual(layer.getCurrentStateIndex(), hitIndex, "종료 시각 앞");
	animator.update(0.2);
	check(layer.isInTransition() && layer.getNextStateIndex() === idleIndex, "종료 시각을 지나면 돌아간다");
	animator.play(0, runIndex, 0.25);
	checkNear(layer.getCurrentNormalizedTime(), 0.25, 0, "바로 틀기");
	check(!layer.isInTransition(), "바로 틀면 섞지 않는다");
});

runSection("끼어들기는 얼린 자세에서 이어진다", () => {
	const skeleton = createBodySkeleton();
	const createClip = (name, x) => new E.AnimationClip3D(skeleton, name, 1, [{ nodeIndex: 0, path: "translation", times: [0], values: [x, 0, 0] }]);
	const animator = new E.Animator3D(skeleton);
	const layer = animator.getLayer(0);
	layer.addState(new E.AnimationState3D("idle", createClip("idle", 0)));
	layer.addState(new E.AnimationState3D("run", createClip("run", 10)));
	layer.addState(new E.AnimationState3D("jump", createClip("jump", 50)));
	const toRun = new E.AnimationTransition3D(0, 1);
	toRun.setDuration(0.4);
	toRun.setInterruptible(true);
	toRun.addCondition("run", AnimationConditionMode.if);
	layer.addTransition(toRun);
	const toJump = new E.AnimationTransition3D(1, 2);
	toJump.setDuration(0.2);
	toJump.addCondition("jump", AnimationConditionMode.if);
	layer.addTransition(toJump);
	animator.setBool("run", true);
	animator.update(0.1);
	animator.update(0.1);
	checkNear(animator.getPose().getJointTranslation(0).x, 2.5, 1e-12, "끊기 앞");
	animator.setTrigger("jump");
	animator.update(0.1);
	checkEqual(layer.getCurrentStateIndex(), 1, "들어가던 상태가 지금 상태");
	checkEqual(layer.getNextStateIndex(), 2, "새로 들어가는 상태");
	checkNear(animator.getPose().getJointTranslation(0).x, 5, 1e-12, "끊긴 순간의 자세 그대로");
	animator.update(0.1);
	checkNear(animator.getPose().getJointTranslation(0).x, 27.5, 1e-12, "얼린 자세와 새 상태의 반");
	animator.crossFade(0, 0, 0.1);
	animator.update(0.05);
	checkNear(animator.getPose().getJointTranslation(0).x, 13.75, 1e-12, "얼린 자세를 다시 얼려 섞는다");
	animator.update(0.05);
	checkNear(animator.getPose().getJointTranslation(0).x, 0, 1e-12, "섞기가 끝나면 새 상태만");
	checkEqual(layer.getCurrentStateIndex(), 0, "지금 상태");
});

runSection("층: 마스크, 더하기, 비치는 상태", () => {
	const skeleton = createBodySkeleton();
	const createClip = (name, valueList) => new E.AnimationClip3D(skeleton, name, 1, [0, 1, 2, 3, 4].map((jointIndex) => ({ nodeIndex: jointIndex, path: "translation", times: valueList.map((value, index) => index), values: valueList.flatMap((value) => [value, 0, 0]) })));
	const animator = new E.Animator3D(skeleton);
	animator.getLayer(0).addState(new E.AnimationState3D("base", createClip("base", [1])));
	const upperLayer = new E.AnimatorLayer3D("upper");
	const mask = new E.PoseMask3D(skeleton);
	mask.setBranchWeight(2, 1);
	upperLayer.setMask(mask);
	upperLayer.addState(new E.AnimationState3D("none"));
	upperLayer.addState(new E.AnimationState3D("aim", createClip("aim", [9])));
	checkEqual(animator.addLayer(upperLayer), 1, "층 번호");
	const breatheLayer = new E.AnimatorLayer3D("breathe");
	breatheLayer.setBlendMode(E.AnimatorLayerBlendMode.additive);
	breatheLayer.setWeight(0.5);
	breatheLayer.addState(new E.AnimationState3D("breathe", createClip("breathe", [100, 104])));
	animator.addLayer(breatheLayer);
	const readX = (jointIndex) => animator.getPose().getJointTranslation(jointIndex).x;
	animator.update(0.25);
	checkNear([readX(0), readX(2)], [1.5, 1.5], 1e-12, "없음 상태는 비치고, 더하기는 첫 자세와의 차이만 반");
	animator.crossFade(1, 1, 0.5);
	animator.update(0.25);
	checkNear([readX(0), readX(4), readX(2), readX(3)], [2, 2, 1 + 4 + 1, 1 + 4 + 1], 1e-12, "나타나는 상체는 반만, 하체는 그대로");
	animator.update(0.25);
	checkNear([readX(1), readX(2)], [1 + 1.5, 9 + 1.5], 1e-12, "다 나타난 상체");
	upperLayer.setWeight(0);
	breatheLayer.setWeight(0);
	animator.update(0.1);
	checkNear([readX(0), readX(2)], [1, 1], 1e-12, "무게 0 인 층은 없는 것");
});

runSection("사건의 차례와 되풀이 경계", () => {
	const skeleton = createBodySkeleton();
	const clip = new E.AnimationClip3D(skeleton, "walk", 1, []);
	clip.addEvent("middle", 0.5);
	clip.addEvent("start", 0);
	clip.addEvent("end", 1);
	clip.addEvent("middleSecond", 0.5);
	const animator = new E.Animator3D(skeleton);
	animator.getLayer(0).addState(new E.AnimationState3D("walk", clip));
	const takeNames = () => animator.takeEvents().map((event) => event.getName()).join(",");
	animator.update(0);
	checkEqual(takeNames(), "", "시간이 흐르지 않으면 나지 않는다");
	animator.update(0.25);
	checkEqual(takeNames(), "start", "첫 갱신은 시작 시각 포함");
	animator.update(0.25);
	checkEqual(takeNames(), "middle,middleSecond", "딱 그 시각에 닿으면 난다, 같은 시각은 넣은 차례");
	animator.update(0.25);
	checkEqual(takeNames(), "", "지난 사건은 다시 나지 않는다");
	animator.update(0.25);
	checkEqual(takeNames(), "end,start", "경계에 닿으면 끝 다음 시작");
	animator.update(2.5);
	checkEqual(takeNames(), "middle,middleSecond,end,start,middle,middleSecond,end,start,middle,middleSecond", "한 갱신에 여러 바퀴");
	animator.getLayer(0).getStates()[0].setSpeed(-1);
	animator.update(1);
	checkEqual(takeNames(), "start,end,middleSecond,middle", "거꾸로 돌면 거꾸로 난다");

	// 되풀이하지 않는 클립은 끝 사건을 한 번만 낸다.
	const onceClip = new E.AnimationClip3D(skeleton, "once", 0.5, []);
	onceClip.setLoop(false);
	onceClip.addEvent("end", 0.5);
	const onceAnimator = new E.Animator3D(skeleton);
	onceAnimator.getLayer(0).addState(new E.AnimationState3D("once", onceClip));
	let eventCount = 0;
	for (let frameIndex = 0; frameIndex < 100; ++frameIndex) {
		onceAnimator.update(1 / 30);
		eventCount += onceAnimator.takeEvents().length;
	}
	checkEqual(eventCount, 1, "끝 사건은 한 번");

	// 작은 걸음으로 60 초를 돌아도 바퀴마다 정확히 한 번씩.
	const longAnimator = new E.Animator3D(skeleton);
	longAnimator.getLayer(0).addState(new E.AnimationState3D("walk", clip));
	let middleCount = 0;
	for (let frameIndex = 0; frameIndex < 60 * 144; ++frameIndex) {
		longAnimator.update(1 / 144);
		middleCount += longAnimator.takeEvents().filter((event) => event.getName() === "middle").length;
	}
	checkEqual(middleCount, 60, "바퀴마다 한 번");
});

runSection("섞는 상태의 사건은 몫을 달고 난다", () => {
	const skeleton = createBodySkeleton();
	const createClip = (name) => {
		const clip = new E.AnimationClip3D(skeleton, name, 1, []);
		clip.addEvent("foot", 0.5);
		return clip;
	};
	const animator = new E.Animator3D(skeleton);
	animator.getLayer(0).addState(new E.AnimationState3D("walk", createClip("walk")));
	animator.getLayer(0).addState(new E.AnimationState3D("run", createClip("run")));
	animator.update(0.4);
	animator.crossFade(0, 1, 0.4, 0.4);
	animator.update(0.1);
	const eventList = animator.takeEvents();
	checkEqual(eventList.map((event) => event.getClipName()).join(","), "walk,run", "두 상태 모두 난다");
	checkNear(eventList.map((event) => event.getWeight()), [0.75, 0.25], 1e-12, "몫");
	checkEqual(eventList[0].getLayerIndex(), 0, "층 번호");
});

runSection("트리거 하나로 두 층이 함께 넘어간다", () => {
	const skeleton = createBodySkeleton();
	const animator = new E.Animator3D(skeleton);
	const upperLayer = new E.AnimatorLayer3D("upper");
	animator.addLayer(upperLayer);
	for (const layer of [animator.getLayer(0), upperLayer]) {
		layer.addState(new E.AnimationState3D("none"));
		layer.addState(new E.AnimationState3D("attack"));
		const toAttack = new E.AnimationTransition3D(0, 1);
		toAttack.addCondition("attack", AnimationConditionMode.if);
		layer.addTransition(toAttack);
	}
	animator.setTrigger("attack");
	animator.update(0.1);
	checkEqual(animator.getLayer(0).getCurrentStateIndex(), 1, "바탕 층");
	checkEqual(upperLayer.getCurrentStateIndex(), 1, "위 층");
	check(!animator.getTrigger("attack"), "모두 본 뒤에 풀린다");
});

// 뿌리 옮김.
runSection("뿌리 옮김의 합은 클립의 옮김과 같다", () => {
	// 부모가 돌아가 있고(블렌더의 위 축 z) 크기가 0.01 인 뼈대에서도 모델 공간으로 나온다.
	const armatureRotation = Quaternion.createFromEuler(-Math.PI / 2, 0, 0);
	const createSkeleton = (isArmature) => {
		if (!isArmature) {
			return new E.Skeleton3D([createJoint("armature", null, 0, 0, 0), createJoint("root", 0, 0, 0, 0), createJoint("hips", 1, 0, 1, 0)]);
		}
		const armature = createJoint("armature", null, 0, 0, 0, armatureRotation);
		armature.scale = Vector3.create(0.01, 0.01, 0.01);
		return new E.Skeleton3D([armature, createJoint("root", 0, 0, 0, 0), createJoint("hips", 1, 0, 0, 100)]);
	};
	for (const isArmature of [false, true]) {
		const skeleton = createSkeleton(isArmature);
		// 2 초에 앞(+z)으로 3 미터 가며 위로 0.2 오르내리는 클립.
		const translationList = isArmature ? [0, 0, 0, 50, -150, 20, 0, -300, 0] : [0, 0, 0, 0.5, 0.2, 1.5, 0, 0, 3];
		const clip = new E.AnimationClip3D(skeleton, "walk", 2, [{ nodeIndex: 1, path: "translation", times: [0, 1, 2], values: translationList }]);
		for (const frameRate of [30, 60, 144]) {
			const animator = new E.Animator3D(skeleton);
			animator.getLayer(0).addState(new E.AnimationState3D("walk", clip));
			animator.setRootMotionJoint(1);
			const position = [0, 0, 0];
			for (let frameIndex = 0; frameIndex < frameRate * 5; ++frameIndex) {
				animator.update(1 / frameRate);
				const translation = animator.getRootMotionTranslation();
				position[0] += translation.x;
				position[1] += translation.y;
				position[2] += translation.z;
				const rootPosition = animator.getPose().getModelPosition(1);
				checkNear([rootPosition.x, rootPosition.z], [0, 0], 1e-9, "몸은 제자리");
			}
			checkNear(position, [0.5, 0, 7.5], 1e-9, `5 초 = 두 바퀴 반의 옮김 (${frameRate})`);
			const time = animator.getLayer(0).getCurrentNormalizedTime();
			checkNear(animator.getPose().getModelPosition(1).y, (time - Math.floor(time)) * 0.4, 1e-9, "세로는 자세에 남는다");
		}
	}
});

runSection("돌면서 가는 뿌리 옮김", () => {
	const skeleton = new E.Skeleton3D([createJoint("root", null, 0, 0, 0)]);
	// 1 초에 90 도 돌며 원을 그리는 클립. (잘게 끊은 키)
	const times = [];
	const translationList = [];
	const rotationList = [];
	for (let keyIndex = 0; keyIndex <= 30; ++keyIndex) {
		const angle = keyIndex / 30 * Math.PI / 2;
		times.push(keyIndex / 30);
		translationList.push(1 - Math.cos(angle), 0, Math.sin(angle));
		rotationList.push(0, Math.sin(angle / 2), 0, Math.cos(angle / 2));
	}
	const clip = new E.AnimationClip3D(skeleton, "turn", 1, [{ nodeIndex: 0, path: "translation", times: times, values: translationList }, { nodeIndex: 0, path: "rotation", times: times, values: rotationList }]);
	const animator = new E.Animator3D(skeleton);
	animator.getLayer(0).addState(new E.AnimationState3D("turn", clip));
	animator.setRootMotionJoint(0);
	let heading = Quaternion.identity();
	let x = 0;
	let z = 0;
	const advance = (deltaTime) => {
		animator.update(deltaTime);
		const translation = animator.getRootMotionTranslation();
		const angle = 2 * Math.atan2(heading.y, heading.w);
		x += translation.x * Math.cos(angle) + translation.z * Math.sin(angle);
		z += translation.z * Math.cos(angle) - translation.x * Math.sin(angle);
		heading = heading.multiply(animator.getRootMotionRotation());
	};
	for (let frameIndex = 0; frameIndex < 60; ++frameIndex) {
		advance(1 / 60);
		checkNear(animator.getPose().getJointRotation(0).y, 0, 1e-9, "도는 동안 몸의 돌림은 빠져 있다");
	}
	checkNear([x, z], [1, 1], 1e-9, "네 바퀴의 1");
	checkNear([heading.y, heading.w], [Math.sin(Math.PI / 4), Math.cos(Math.PI / 4)], 1e-9, "90 도");
	const rootRotation = animator.getPose().getJointRotation(0);
	checkNear([rootRotation.y, Math.abs(rootRotation.w)], [0, 1], 1e-9, "몸의 돌림은 빠진다");
	advance(3);
	checkNear([x, z], [0, 0], 1e-9, "한 갱신에 세 바퀴를 더 돌면 제자리");
	animator.getLayer(0).getStates()[0].setSpeed(-1);
	advance(2.5);
	const angle = -2.5 * Math.PI / 2;
	checkNear([x, z], [1 - Math.cos(angle), Math.sin(angle)], 1e-9, "거꾸로 두 바퀴 반");

	// 돌림을 끄면 자세에 남는다.
	animator.setRootMotionParts(true, true, false);
	animator.play(0, 0, 0);
	animator.getLayer(0).getStates()[0].setSpeed(1);
	animator.update(0.5);
	checkNear(animator.getRootMotionRotation().y, 0, 1e-12, "돌림을 껐다");
	checkNear(animator.getPose().getJointRotation(0).y, Math.sin(Math.PI / 8), 1e-9, "자세에 남은 돌림");
});

runSection("전이와 트리의 뿌리 옮김은 무게로 섞인다", () => {
	const skeleton = new E.Skeleton3D([createJoint("root", null, 0, 0, 0)]);
	const createClip = (name, duration, z) => new E.AnimationClip3D(skeleton, name, duration, [{ nodeIndex: 0, path: "translation", times: [0, duration], values: [0, 0, 0, 0, 0, z] }]);
	const tree = new E.BlendTree3D(E.BlendTreeType3D.oneDimensional);
	tree.setParameterNames("speed");
	tree.addChild(createClip("walk", 1, 1), 0);
	tree.addChild(createClip("run", 0.5, 2), 1);
	const animator = new E.Animator3D(skeleton);
	animator.getLayer(0).addState(new E.AnimationState3D("move", tree));
	animator.getLayer(0).addState(new E.AnimationState3D("stand", createClip("stand", 1, 0)));
	animator.setRootMotionJoint(0);
	animator.setFloat("speed", 0.5);
	animator.update(0.1);
	checkNear(animator.getRootMotionTranslation().z, 0.1 / 0.75 * 1.5, 1e-12, "한 바퀴에 보폭의 평균만큼");
	animator.crossFade(0, 1, 0.4);
	animator.update(0.1);
	checkNear(animator.getRootMotionTranslation().z, 0.75 * 0.1 / 0.75 * 1.5, 1e-12, "나가는 상태의 몫만큼");
});

// 역운동학.
//==============================================================================
// 두 자리의 거리.
//==============================================================================
function measureDistance(left, right) {
	return Math.hypot(left.x - right.x, left.y - right.y, left.z - right.z);
}

runSection("두 뼈 IK 는 닿는 목표에 닿고 뼈 길이를 지킨다", () => {
	// 어깨에 비틀림 뼈가 있고 부모가 돌아가고 크기가 2 인 팔. (윗뼈 0.6, 아랫뼈 0.5)
	const chest = createJoint("chest", null, 0.1, 1.2, -0.2, Quaternion.createFromEuler(0.3, -0.8, 0.2));
	chest.scale = Vector3.create(2, 2, 2);
	const skeleton = new E.Skeleton3D([chest, createJoint("shoulder", 0, 0.1, 0, 0, Quaternion.createFromEuler(0, 0, -0.5)), createJoint("twist", 1, 0.15, 0, 0), createJoint("elbow", 2, 0.15, 0, 0, Quaternion.createFromEuler(0, 0.4, 0)), createJoint("hand", 3, 0.25, 0, 0, Quaternion.createFromEuler(0.2, 0.1, 0))]);
	const armIk = new E.TwoBoneIk3D(skeleton, 1, 3, 4);
	const pose = new E.Pose3D(skeleton);
	const shoulder = pose.getModelPosition(1);
	const restRotation = pose.getModelRotation(4);
	const restPosition = pose.getModelPosition(4);
	const poleDirection = Vector3.create(0.2, -1, 0.1);
	let reachedCount = 0;
	for (let index = 0; index < 400; ++index) {
		// 거리 0.02 ~ 1.4, 온 방향.
		const height = 1 - 2 * ((index * 0.618034) % 1);
		const angle = index * 2.4;
		const radius = 0.02 + 1.38 * ((index * 0.7548777) % 1);
		const horizontal = Math.sqrt(1 - height * height);
		const target = Vector3.create(shoulder.x + Math.cos(angle) * horizontal * radius, shoulder.y + height * radius, shoulder.z + Math.sin(angle) * horizontal * radius);
		pose.setToBind();
		armIk.setTargetPosition(target);
		armIk.setPoleDirection(index % 2 === 0 ? poleDirection : null);
		const isReached = armIk.solve(pose);
		checkEqual(isReached, radius >= 0.1 && radius <= 1.1, "닿는 거리인지 " + radius);
		const elbow = pose.getModelPosition(3);
		const hand = pose.getModelPosition(4);
		checkNear(measureDistance(pose.getModelPosition(1), shoulder), 0, 1e-12, "어깨는 제자리");
		checkNear([measureDistance(shoulder, elbow), measureDistance(elbow, hand)], [0.6, 0.5], 1e-9, "뼈 길이");
		if (isReached) {
			reachedCount++;
			checkNear(measureDistance(hand, target), 0, 1e-7, "목표에 닿는다 " + index);
			if (index % 2 === 0) {
				// 팔꿈치는 목표 축에 수직인 극 방향 쪽에 있다.
				const axis = [(target.x - shoulder.x) / radius, (target.y - shoulder.y) / radius, (target.z - shoulder.z) / radius];
				const bend = [elbow.x - shoulder.x, elbow.y - shoulder.y, elbow.z - shoulder.z];
				const pole = [poleDirection.x, poleDirection.y, poleDirection.z];
				const project = (vector) => {
					const along = vector[0] * axis[0] + vector[1] * axis[1] + vector[2] * axis[2];
					return vector.map((value, component) => value - axis[component] * along);
				};
				const bendSide = project(bend);
				const poleSide = project(pole);
				const bendLength = Math.hypot(...bendSide);
				if (bendLength > 1e-4) {
					const cosine = (bendSide[0] * poleSide[0] + bendSide[1] * poleSide[1] + bendSide[2] * poleSide[2]) / bendLength / Math.hypot(...poleSide);
					checkNear(cosine, 1, 1e-6, "극 방향 " + index);
				}
			}
		}
		else if (radius > 1.1) {
			checkNear(measureDistance(shoulder, hand), 1.1, 1e-7, "닿지 않으면 곧게");
			checkNear(measureDistance(hand, target), radius - 1.1, 1e-7, "목표를 가리킨다");
		}
		const handRotation = pose.getModelRotation(4);
		checkNear(Math.abs(handRotation.x * restRotation.x + handRotation.y * restRotation.y + handRotation.z * restRotation.z + handRotation.w * restRotation.w), 1, 1e-9, "손의 돌림은 그대로");
	}
	check(reachedCount > 200, "닿은 수 " + reachedCount);

	// 무게: 0 이면 그대로, 반이면 반만 간다. 목표 돌림도 맞춘다.
	pose.setToBind();
	armIk.setPoleDirection(null);
	const target = Vector3.create(shoulder.x + 0.3, shoulder.y - 0.5, shoulder.z + 0.2);
	armIk.setTargetPosition(target);
	armIk.setWeight(0);
	check(!armIk.solve(pose), "무게 0");
	checkNear(pose.getValues(), skeleton.getBindValues(), 0, "무게 0 이면 그대로");
	armIk.setWeight(0.5);
	const targetRotation = Quaternion.createFromEuler(1, 0.5, -0.3);
	armIk.setTargetRotation(targetRotation);
	armIk.solve(pose);
	checkNear(measureDistance(pose.getModelPosition(4), Vector3.create((restPosition.x + target.x) / 2, (restPosition.y + target.y) / 2, (restPosition.z + target.z) / 2)), 0, 1e-9, "반만 간다");
	armIk.setWeight(1);
	armIk.solve(pose);
	const handRotation = pose.getModelRotation(4);
	checkNear(Math.abs(handRotation.x * targetRotation.x + handRotation.y * targetRotation.y + handRotation.z * targetRotation.z + handRotation.w * targetRotation.w), 1, 1e-12, "목표 돌림");
	check(!new E.TwoBoneIk3D(skeleton, 3, 1, 4).solve(pose), "차례가 틀린 관절");
});

runSection("곧은 다리도 극 방향으로 굽는다", () => {
	const skeleton = new E.Skeleton3D([createJoint("hip", null, 0, 1, 0), createJoint("knee", 0, 0, -0.5, 0), createJoint("foot", 1, 0, -0.5, 0)]);
	const legIk = new E.TwoBoneIk3D(skeleton, 0, 1, 2);
	legIk.setTargetPosition(Vector3.create(0, 0.3, 0));
	legIk.setPoleDirection(Vector3.create(0, 0, 1));
	const pose = new E.Pose3D(skeleton);
	check(legIk.solve(pose), "닿는다");
	const knee = pose.getModelPosition(1);
	checkNear([knee.x, knee.y, knee.z], [0, 0.65, Math.sqrt(0.25 - 0.35 * 0.35)], 1e-9, "무릎은 앞으로");
});

runSection("보기 IK 는 목표를 정확히 보고 몫을 나눈다", () => {
	const skeleton = new E.Skeleton3D([createJoint("spine", null, 0, 1, 0, Quaternion.createFromEuler(-Math.PI / 2, 0, 0)), createJoint("neck", 0, 0, 0, 0.4, Quaternion.createFromEuler(0.1, 0, 0)), createJoint("head", 1, 0, 0, 0.1, Quaternion.createFromEuler(0.2, 0, 0.3))]);
	const lookAt = new E.LookAtIk3D(skeleton, [0, 1, 2], [1, 1, 2]);
	const pose = new E.Pose3D(skeleton);
	const bindRotation = pose.getModelRotation(2);
	const conjugate = Quaternion.create(-bindRotation.x, -bindRotation.y, -bindRotation.z, bindRotation.w);
	// 처음 자세에서 앞(+z)과 위(+y)이던 방향이 지금 어디인지.
	const readDirection = (x, y, z) => {
		const turn = pose.getModelRotation(2).multiply(conjugate);
		const rotated = turn.multiply(Quaternion.create(x, y, z, 0)).multiply(Quaternion.create(-turn.x, -turn.y, -turn.z, turn.w));
		return [rotated.x, rotated.y, rotated.z];
	};
	for (const target of [[3, 1.5, 3], [-2, 0.2, 1], [0.5, 4, 0.2], [0, 1.6, -5]]) {
		pose.setToBind();
		lookAt.setTargetPosition(Vector3.create(...target));
		check(lookAt.solve(pose), "정확히 본다");
		const head = pose.getModelPosition(2);
		const direction = [target[0] - head.x, target[1] - head.y, target[2] - head.z];
		const length = Math.hypot(...direction);
		checkNear(readDirection(0, 0, 1), direction.map((value) => value / length), 1e-9, "앞 방향이 목표를 본다");
		const side = readDirection(1, 0, 0);
		checkNear(side[1], 0, 1e-9, "고개가 옆으로 기울지 않는다");
	}

	// 좌우로 80 도 떨어진 목표는 1 : 1 : 2 로 나뉜다. (멀어서 자리의 차이는 작다)
	pose.setToBind();
	const angle = 80 * Math.PI / 180;
	lookAt.setTargetPosition(Vector3.create(Math.sin(angle) * 1e6, 1.5, Math.cos(angle) * 1e6));
	lookAt.solve(pose);
	const bindPose = new E.Pose3D(skeleton);
	const measureTurn = (jointIndex) => {
		const now = pose.getModelRotation(jointIndex);
		const rest = bindPose.getModelRotation(jointIndex);
		return 2 * Math.acos(Math.min(Math.abs(now.x * rest.x + now.y * rest.y + now.z * rest.z + now.w * rest.w), 1)) * 180 / Math.PI;
	};
	checkNear([measureTurn(0), measureTurn(1), measureTurn(2)], [20, 40, 80], 1e-3, "나눈 몫");

	// 한도와 무게.
	lookAt.setMaximumAngle(30 * Math.PI / 180);
	pose.setToBind();
	check(!lookAt.solve(pose), "한도에 걸리면 거짓");
	checkNear(measureTurn(2), 30, 1e-3, "한도까지만");
	lookAt.setMaximumAngle(Math.PI);
	lookAt.setWeight(0.25);
	pose.setToBind();
	lookAt.solve(pose);
	checkNear(measureTurn(2), 20, 1e-3, "무게만큼만");
});

runSection("사슬 IK: 닿음, 곧게 펴짐, 한도", () => {
	const jointList = [createJoint("tail0", null, 0, 0, 0)];
	for (let index = 1; index <= 5; ++index) {
		jointList.push(createJoint("tail" + index, index - 1, 0, 0.1, 0.4, Quaternion.createFromEuler(0.2, 0.1 * index, 0)));
	}
	const skeleton = new E.Skeleton3D(jointList);
	const boneLength = Math.hypot(0.1, 0.4);
	const chainIk = new E.ChainIk3D(skeleton, 0, 5);
	chainIk.setIteration(64);
	const pose = new E.Pose3D(skeleton);
	const checkLengths = () => {
		for (let index = 0; index < 5; ++index) {
			checkNear(measureDistance(pose.getModelPosition(index), pose.getModelPosition(index + 1)), boneLength, 1e-9, "뼈 길이");
		}
	};
	for (let index = 0; index < 100; ++index) {
		const height = 1 - 2 * ((index * 0.618034) % 1);
		const radius = 0.3 + 1.6 * ((index * 0.7548777) % 1);
		const horizontal = Math.sqrt(1 - height * height);
		const target = Vector3.create(Math.cos(index * 2.4) * horizontal * radius, height * radius, Math.sin(index * 2.4) * horizontal * radius);
		pose.setToBind();
		chainIk.setTargetPosition(target);
		check(chainIk.solve(pose), "닿는다 " + index);
		checkNear(measureDistance(pose.getModelPosition(5), target), 0, 5 * boneLength * 1e-4 + 1e-9, "목표에 닿는다 " + index);
		checkLengths();
	}

	// 닿을 수 없는 목표로 곧게.
	pose.setToBind();
	chainIk.setTargetPosition(Vector3.create(6, 8, 0));
	check(!chainIk.solve(pose), "닿지 않으면 거짓");
	for (let index = 1; index <= 5; ++index) {
		const position = pose.getModelPosition(index);
		checkNear([position.x, position.y, position.z], [0.6 * boneLength * index, 0.8 * boneLength * index, 0], 1e-9, "곧은 줄 위");
	}

	// 곧은 사슬이 제 줄 위의 가까운 목표를 받아도 굽는다.
	const straightSkeleton = new E.Skeleton3D([createJoint("a", null, 0, 0, 0), createJoint("b", 0, 0, 0, 1), createJoint("c", 1, 0, 0, 1), createJoint("d", 2, 0, 0, 1)]);
	const straightIk = new E.ChainIk3D(straightSkeleton, 0, 3);
	straightIk.setIteration(64);
	straightIk.setTargetPosition(Vector3.create(0, 0, 1.7));
	const straightPose = new E.Pose3D(straightSkeleton);
	check(straightIk.solve(straightPose), "곧은 사슬도 닿는다");

	// 관절 한도: 어느 관절도 들어온 자세에서 20 도 넘게 벗어나지 않는다.
	const limit = 20 * Math.PI / 180;
	for (let index = 0; index < 5; ++index) {
		chainIk.setJointLimit(index, limit);
	}
	for (const target of [[1, 1, 1], [-1, 0.5, 0.2], [0, -1.5, 0.5]]) {
		pose.setToBind();
		chainIk.setTargetPosition(Vector3.create(...target));
		chainIk.solve(pose);
		checkLengths();
		for (let index = 0; index < 5; ++index) {
			const now = pose.getJointRotation(index);
			const offset = index * 10 + 3;
			const bindValues = skeleton.getBindValues();
			const dot = Math.abs(now.x * bindValues[offset] + now.y * bindValues[offset + 1] + now.z * bindValues[offset + 2] + now.w * bindValues[offset + 3]);
			check(2 * Math.acos(Math.min(dot, 1)) <= limit + 1e-6, "한도 안 " + index);
		}
	}

	// 무게 0 이면 그대로.
	pose.setToBind();
	chainIk.setWeight(0);
	chainIk.solve(pose);
	checkNear(pose.getValues(), skeleton.getBindValues(), 0, "무게 0");
});

// 스프링 본.
//==============================================================================
// 옆으로 뻗은 관절 다섯의 사슬이 달린 머리.
//==============================================================================
function createHairSkeleton() {
	const jointList = [createJoint("head", null, 0, 1.5, 0), createJoint("hair0", 0, 0, 0.12, 0)];
	for (let index = 1; index <= 4; ++index) {
		jointList.push(createJoint("hair" + index, index, 0.1, 0, 0));
	}
	return new E.Skeleton3D(jointList);
}

//==============================================================================
// 스프링 본 값 하나.
//==============================================================================
function createSpringSettings(stiffness, gravityPower, dragForce, hitRadius) {
	const settings = new E.SpringBoneSettings3D();
	settings.stiffness = stiffness;
	settings.gravityPower = gravityPower;
	settings.dragForce = dragForce;
	settings.hitRadius = hitRadius;
	return settings;
}

runSection("스프링 본의 한 걸음은 명세의 셈과 같다", () => {
	const skeleton = new E.Skeleton3D([createJoint("root", null, 0, 1, 0), createJoint("bone", 0, 0.2, 0, 0), createJoint("tip", 1, 0.3, 0.1, 0)]);
	const system = new E.SpringBoneSystem3D(skeleton);
	const chain = new E.SpringBoneChain3D(skeleton, [1, 2]);
	chain.setSettings(createSpringSettings(0.8, 0.6, 0.35, 0));
	system.addChain(chain);
	const pose = new E.Pose3D(skeleton);
	// 명세의 꼴 그대로 따로 셈한 것. (뿌리가 z 축으로 돈다)
	const length = Math.hypot(0.3, 0.1);
	let previousTail = null;
	let currentTail = null;
	for (let frameIndex = 0; frameIndex < 120; ++frameIndex) {
		const angle = 0.5 * Math.sin(frameIndex * 0.12);
		pose.setToBind();
		pose.setJointRotation(0, Quaternion.createFromEuler(0, 0, angle));
		system.update(pose, 1 / 60);
		const rotate = (x, y) => [x * Math.cos(angle) - y * Math.sin(angle), x * Math.sin(angle) + y * Math.cos(angle)];
		const headOffset = rotate(0.2, 0);
		const head = [headOffset[0], 1 + headOffset[1]];
		const rest = rotate(0.3 / length, 0.1 / length);
		if (currentTail === null) {
			currentTail = [head[0] + rest[0] * length, head[1] + rest[1] * length];
			previousTail = currentTail;
		}
		let nextTail = [0, 1].map((axis) => currentTail[axis] + (currentTail[axis] - previousTail[axis]) * (1 - 0.35) + rest[axis] * 0.8 / 60 + (axis === 1 ? -0.6 / 60 : 0));
		const distance = Math.hypot(nextTail[0] - head[0], nextTail[1] - head[1]);
		nextTail = [0, 1].map((axis) => head[axis] + (nextTail[axis] - head[axis]) / distance * length);
		previousTail = currentTail;
		currentTail = nextTail;
		const tip = pose.getModelPosition(2);
		checkNear([tip.x, tip.y, tip.z], [currentTail[0], currentTail[1], 0], 1e-9, "명세와 같은 끝자리 " + frameIndex);
	}
});

runSection("스프링 본: 중력으로 처지고 뼈 길이를 지키고 뻣뻣하면 돌아온다", () => {
	const skeleton = createHairSkeleton();
	const system = new E.SpringBoneSystem3D(skeleton);
	const chain = new E.SpringBoneChain3D(skeleton, skeleton.getJointChain(1, 5));
	chain.setSettings(createSpringSettings(0.02, 1, 0.3, 0));
	system.addChain(chain);
	const pose = new E.Pose3D(skeleton);
	const run = (frameCount) => {
		for (let frameIndex = 0; frameIndex < frameCount; ++frameIndex) {
			pose.setToBind();
			system.update(pose, 1 / 60);
			for (let jointIndex = 1; jointIndex < 5; ++jointIndex) {
				checkNear(measureDistance(pose.getModelPosition(jointIndex), pose.getModelPosition(jointIndex + 1)), 0.1, 1e-9, "뼈 길이");
			}
		}
	};
	run(600);
	const hanging = pose.getModelPosition(5);
	check(hanging.y < 1.62 - 0.39 && Math.abs(hanging.x) < 0.05, "거의 아래로 처진다: " + hanging.x + ", " + hanging.y);
	checkNear(measureDistance(pose.getModelPosition(1), Vector3.create(0, 1.62, 0)), 0, 1e-12, "첫 관절은 제자리");
	chain.setSettings(createSpringSettings(4, 0, 0.5, 0));
	run(600);
	const returned = pose.getModelPosition(5);
	checkNear([returned.x, returned.y], [0.4, 1.62], 1e-6, "뻣뻣하면 원래 자세로");
});

runSection("스프링 본은 공과 캡슐을 뚫지 않는다", () => {
	const skeleton = createHairSkeleton();
	const system = new E.SpringBoneSystem3D(skeleton);
	system.addCollider(E.SpringBoneCollider3D.createSphere(0, Vector3.create(0.12, 0.02, 0.01), 0.08));
	system.addCollider(E.SpringBoneCollider3D.createCapsule(0, Vector3.create(-0.2, -0.2, 0.03), Vector3.create(0.4, -0.16, 0.03), 0.06));
	const chain = new E.SpringBoneChain3D(skeleton, skeleton.getJointChain(1, 5));
	const hitRadius = 0.015;
	chain.setSettings(createSpringSettings(0.05, 1.5, 0.2, hitRadius));
	system.addChain(chain);
	const pose = new E.Pose3D(skeleton);
	let smallestGap = Infinity;
	let touchCount = 0;
	for (let frameIndex = 0; frameIndex < 1440; ++frameIndex) {
		// 144 프레임으로 머리를 흔든다.
		pose.setToBind();
		pose.setJointRotation(0, Quaternion.createFromEuler(0, 0.6 * Math.sin(frameIndex * 0.02), 0.25 * Math.sin(frameIndex * 0.031)));
		system.update(pose, 1 / 144);
		const head = pose.getModelPosition(0);
		const headRotation = pose.getModelRotation(0);
		const place = (x, y, z) => {
			const rotated = headRotation.multiply(Quaternion.create(x, y, z, 0)).multiply(Quaternion.create(-headRotation.x, -headRotation.y, -headRotation.z, headRotation.w));
			return Vector3.create(head.x + rotated.x, head.y + rotated.y, head.z + rotated.z);
		};
		const sphere = place(0.12, 0.02, 0.01);
		const start = place(-0.2, -0.2, 0.03);
		const end = place(0.4, -0.16, 0.03);
		for (let jointIndex = 2; jointIndex <= 5; ++jointIndex) {
			const tail = pose.getModelPosition(jointIndex);
			const sphereGap = measureDistance(tail, sphere) - 0.08 - hitRadius;
			const direction = end.subtract(start);
			const along = Math.min(Math.max(tail.subtract(start).dot(direction) / direction.dot(direction), 0), 1);
			const capsuleGap = measureDistance(tail, start.add(direction.multiplyScalar(along))) - 0.06 - hitRadius;
			smallestGap = Math.min(smallestGap, sphereGap, capsuleGap);
			touchCount += sphereGap < 1e-6 || capsuleGap < 1e-6 ? 1 : 0;
		}
	}
	check(touchCount > 100, "실제로 닿았다 " + touchCount);
	check(smallestGap > -1e-6, "뚫지 않는다: " + smallestGap);
});

runSection("스프링 본은 30, 60, 144 프레임에서 비슷하다", () => {
	const skeleton = createHairSkeleton();
	const simulate = (frameRate) => {
		const system = new E.SpringBoneSystem3D(skeleton);
		const chain = new E.SpringBoneChain3D(skeleton, skeleton.getJointChain(1, 5));
		chain.setSettings(createSpringSettings(0.3, 0.8, 0.25, 0));
		system.addChain(chain);
		const pose = new E.Pose3D(skeleton);
		const tipList = [];
		for (let frameIndex = 1; frameIndex <= frameRate * 4; ++frameIndex) {
			const time = frameIndex / frameRate;
			pose.setToBind();
			pose.setJointRotation(0, Quaternion.createFromEuler(0, 0, 0.6 * Math.sin(time * 5)));
			system.setModelTransform(Vector3.create(Math.sin(time * 2), 0, 0), Quaternion.createFromEuler(0, time, 0));
			system.update(pose, 1 / frameRate);
			if (frameIndex % (frameRate / 6) === 0) {
				tipList.push(pose.getModelPosition(5));
			}
		}
		return tipList;
	};
	const tipList30 = simulate(30);
	const tipList60 = simulate(60);
	const tipList144 = simulate(144);
	let largest30 = 0;
	let largest144 = 0;
	let travel = 0;
	for (let index = 0; index < tipList60.length; ++index) {
		largest30 = Math.max(largest30, measureDistance(tipList30[index], tipList60[index]));
		largest144 = Math.max(largest144, measureDistance(tipList144[index], tipList60[index]));
		travel = Math.max(travel, measureDistance(tipList60[index], tipList60[0]));
	}
	check(travel > 0.2, "많이 흔들린다: " + travel);
	check(largest144 < 0.02, "144 와 60 의 차이 (사슬 0.4): " + largest144);
	check(largest30 < 0.05, "30 과 60 의 차이 (사슬 0.4): " + largest30);
});

runSection("스프링 본: 물체의 움직임, 가운데 관절, 다시 시작, 끝 길이", () => {
	const skeleton = createHairSkeleton();
	const createSystem = (centerJointIndex) => {
		const system = new E.SpringBoneSystem3D(skeleton);
		const chain = new E.SpringBoneChain3D(skeleton, skeleton.getJointChain(1, 5));
		chain.setSettings(createSpringSettings(0.2, 0, 0.2, 0));
		chain.setCenterJoint(centerJointIndex);
		system.addChain(chain);
		system.setModelTransform(Vector3.create(100, 0, -50), Quaternion.identity(), 2);
		return system;
	};
	const moveSystem = createSystem(null);
	const centerSystem = createSystem(0);
	const pose = new E.Pose3D(skeleton);
	const run = (system, moveZ, frameCount) => {
		for (let frameIndex = 0; frameIndex < frameCount; ++frameIndex) {
			pose.setToBind();
			system.setModelTransform(Vector3.create(100, 0, -50 + moveZ * (frameIndex + 1)), Quaternion.identity(), 2);
			system.update(pose, 1 / 60);
		}
		return pose.getModelPosition(5);
	};
	check(run(moveSystem, 0.1, 30).z < -0.2, "앞으로 달리면 뒤로 쏠린다");
	checkNear(run(centerSystem, 0.1, 30).z, 0, 1e-9, "가운데 관절을 두면 물체의 움직임은 들지 않는다");
	moveSystem.reset();
	pose.setToBind();
	moveSystem.setModelTransform(Vector3.create(-500, 0, 0), Quaternion.identity(), 2);
	moveSystem.update(pose, 0);
	checkNear(pose.getModelPosition(5).z, 0, 1e-12, "다시 시작하면 받은 자세에서");

	// 끝 길이: 마지막 관절도 돈다. 길이가 없으면 마지막 관절의 회전은 그대로다.
	const chain = new E.SpringBoneChain3D(skeleton, [1, 2, 3, 4, 5]);
	chain.setSettings(createSpringSettings(0.05, 1, 0.5, 0));
	const system = new E.SpringBoneSystem3D(skeleton);
	system.addChain(chain);
	const runBind = () => {
		for (let frameIndex = 0; frameIndex < 120; ++frameIndex) {
			pose.setToBind();
			system.update(pose, 1 / 60);
		}
	};
	runBind();
	checkNear(pose.getJointRotation(5).w, 1, 0, "끝 길이가 없으면 마지막 관절은 그대로");
	check(chain.getJointSettings(0).stiffness === 0.05 && chain.getJointSettings(5) === null, "관절 값");
	chain.setEndLength(0.07);
	runBind();
	const endDirection = pose.getModelRotation(5);
	check(2 * (endDirection.x * endDirection.y + endDirection.w * endDirection.z) < -0.9, "마지막 관절도 아래를 본다");
});

runSection("다른 사슬 끝에 매달린 사슬은 조상 쪽이 돈 뒤에 돈다", () => {
	const jointList = [createJoint("head", null, 0, 1.5, 0), createJoint("hair0", 0, 0, 0.12, 0), createJoint("hair1", 1, 0.2, 0, 0), createJoint("ribbon0", 2, 0, 0.05, 0), createJoint("ribbon1", 3, 0, 0.1, 0.02)];
	const skeleton = new E.Skeleton3D(jointList);
	const system = new E.SpringBoneSystem3D(skeleton);
	// 매달린 쪽을 먼저 더한다.
	for (const jointIndexList of [[3, 4], [1, 2]]) {
		const chain = new E.SpringBoneChain3D(skeleton, jointIndexList);
		chain.setSettings(createSpringSettings(0, 1, 0.5, 0));
		system.addChain(chain);
	}
	const pose = new E.Pose3D(skeleton);
	for (let frameIndex = 0; frameIndex < 600; ++frameIndex) {
		pose.setToBind();
		system.update(pose, 1 / 60);
	}
	const hairDirection = pose.getModelPosition(2).subtract(pose.getModelPosition(1)).normalize();
	const ribbonDirection = pose.getModelPosition(4).subtract(pose.getModelPosition(3)).normalize();
	checkNear([hairDirection.y, ribbonDirection.y], [-1, -1], 1e-6, "둘 다 똑바로 아래");
});

runSection("VRM 의 스프링 본 읽기", () => {
	const skeleton = createHairSkeleton();
	const json = {
		extensions: {
			VRMC_springBone: {
				specVersion: "1.0",
				colliders: [{ node: 0, shape: { sphere: { offset: [0, 0.02, 0], radius: 0.11 } } }, { node: 0, shape: { capsule: { offset: [0, 0, 0], radius: 0.05, tail: [0, -0.3, 0] } } }],
				colliderGroups: [{ name: "head", colliders: [0] }, { name: "neck", colliders: [1, 0] }],
				springs: [{ joints: [{ node: 1, stiffness: 0.1, gravityPower: 1, dragForce: 0.4, hitRadius: 0.01 }, { node: 3, gravityDir: [0, 0, 1] }, { node: 5 }], colliderGroups: [0, 1], center: 0 }],
			},
		},
	};
	checkEqual(E.SpringBoneSystem3D.createFromVrmJson(skeleton, {}), null, "확장이 없으면 null");
	const system = E.SpringBoneSystem3D.createFromVrmJson(skeleton, json);
	checkEqual(system.getColliders().length, 2, "충돌체");
	check(!system.getColliders()[0].isCapsule() && system.getColliders()[1].isCapsule(), "공과 캡슐");
	const chain = system.getChains()[0];
	checkEqual(chain.getJointIndices().join(","), "1,3,5", "사이를 건너뛴 관절");
	checkNear([chain.getJointSettings(0).stiffness, chain.getJointSettings(0).hitRadius, chain.getJointSettings(1).stiffness, chain.getJointSettings(1).dragForce, chain.getJointSettings(1).gravityDirection.z], [0.1, 0.01, 1, 0.5, 1], 0, "값과 기본값");
	const pose = new E.Pose3D(skeleton);
	for (let frameIndex = 0; frameIndex < 300; ++frameIndex) {
		pose.setToBind();
		system.update(pose, 1 / 60);
	}
	checkNear(measureDistance(pose.getModelPosition(1), pose.getModelPosition(3)), 0.2, 1e-9, "건너뛴 뼈도 길이가 그대로");
	checkNear(pose.getJointRotation(2).w, 1, 0, "사이 관절의 회전은 그대로");
	check(pose.getModelPosition(3).y < 1.6, "처진다");
	check(measureDistance(pose.getModelPosition(3), Vector3.create(0, 1.52, 0)) >= 0.12 - 1e-6, "머리 밖에 있다");
});

console.log(`3D 뼈대 애니메이션 시험 ${sectionCount} 묶음 통과`);
