#!/bin/bash
# The reference answer, for Harbor's Oracle agent. It never enters the agent's image.
cat > /app/answer.json <<'EOF'
{
  "eitc": {
    "annual_amount": 4427.0,
    "eligible": true
  },
  "explanation": "Reference answer.",
  "medicaid": {
    "eligible_members": [
      "Yesenia",
      "Emily"
    ],
    "unknown_members": []
  },
  "missing_information": [
    {
      "document": "child_support_history",
      "member": "Yesenia"
    }
  ],
  "snap": {
    "eligible": "unknown",
    "monthly_benefit": 0
  },
  "wic": {
    "eligible_members": [
      "Emily"
    ],
    "unknown_members": []
  }
}
EOF
