Blanket Run is a winter dispatch board for volunteer groups delivering donated blankets and jackets to night shelters. A volunteer joins with a name and the group code, sees collection desks and shelter needs on a live board, and claims a bundle. The claim is a DynamoDB conditional write, so two people cannot take the same bundle. The Race page shows that with two simultaneous claims: one succeeds and one gets a conflict.

The volunteer then plans a run. The planner matches claimed stock to open needs and returns pickup and dropoff stops. If a shelter raises its need, DynamoDB Streams invokes a Lambda that replans any active run still delivering there. The run page polls and shows the change.

The live stack uses AWS Amplify Hosting, Amazon API Gateway, AWS Lambda, and Amazon DynamoDB. Amazon Bedrock is wired in the code but disabled in this deployment. Photo analysis returns empty counts, and volunteers enter counts manually. Need text is parsed with fallback rules, and the volunteer confirms the draft before it is posted.

Live app: https://main.d36m2hn75uiiqe.amplifyapp.com/
Live API: https://f4fujvec47.execute-api.ap-south-1.amazonaws.com
