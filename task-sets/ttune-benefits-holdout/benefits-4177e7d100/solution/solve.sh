#!/bin/bash
# The reference answer, for Harbor's Oracle agent. It never enters the agent's image.
cat > /app/answer.json <<'EOF'
{
  "eitc": {
    "annual_amount": 7316.0,
    "eligible": true
  },
  "explanation": "Reference answer.",
  "medicaid": {
    "eligible_members": [
      "Esperanza"
    ],
    "unknown_members": [
      "Omar",
      "Ahmed",
      "Jasmine",
      "Victor"
    ]
  },
  "missing_information": [
    {
      "document": "pay_stubs",
      "member": "Victor"
    }
  ],
  "snap": {
    "eligible": true,
    "monthly_benefit": 338.0
  },
  "wic": {
    "eligible_members": [],
    "unknown_members": []
  }
}
EOF
