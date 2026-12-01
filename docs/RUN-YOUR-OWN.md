# Run your own class

This deploys your own HandIn on the QoreChain testnet. You need test QOR from the [faucet](https://dashboard.qorechain.io/faucet) for the two `qor1…` addresses `init` prints. The teacher pays for the deploy and the commands, and the relay pays for hand-ins. A hand-in bills 800,000 gas (see the end of [PROOF.md](PROOF.md)).

```sh
node handin.mjs init                       # teacher, relay and the teacher's ML-DSA-87 command key, in ~/.config/handedin
node handin.mjs status                     # after funding both addresses
node handin.mjs register                   # register both accounts' ML-DSA-87 keys (once)
mv deployments.json deployments.ours.json  # deploy refuses to overwrite our deployment
node handin.mjs window open                # the teacher's unscoped window, for the deploy
node handin.mjs deploy
node handin.mjs window scoped              # the teacher's window: HandIn only
node handin.mjs window relay               # the relay's window: HandIn only
node handin.mjs open 1 10                  # assignment 1, due in 10 minutes (add --self-enrol for an open class)
node handin.mjs student-key alice          # a student key; the seed stays in ~/.config/handedin/students
node handin.mjs enrol alice                # the teacher enrols alice's key hash
node handin.mjs hand-in 1 docs/demo/dbms-lab-3.sql --as alice
node handin.mjs verify docs/demo/dbms-lab-3.sql
node handin.mjs drill forged-teacher 1
node handin.mjs drill late 1 docs/demo/dbms-lab-3.sql --as alice   # after the deadline: TooLate
```

After the first hand-in, copy the `sender` from the printed Native reply into `deployments.json` as `"nativeSender"`. `verify` trusts only receipts from that account, so it finds nothing until you do.

`npm test` and `npm run proof` check our deployment, so run them with our `deployments.json` in place. The website's forged-teacher drill reads our `teacher.pub`.
